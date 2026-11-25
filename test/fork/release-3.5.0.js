/**
 * Release 3.5.0 deploy + upgrade rehearsal on a mainnet fork.
 * Both setups need chain id 1 and ENABLE_OPTIMIZER=1 (the CREATE2 addresses depend on the optimized bytecode).
 * MOCHA_JOBS=1 runs the tests in the main process: parallel workers ignore --network, print nothing until the file
 * ends and hide failing BigInt asserts.
 *
 * Local mainnet fork:
 *   MOCHA_JOBS=1 FORK_CHAIN_ID=1 TIMEOUT=1200000 ENABLE_OPTIMIZER=1 BLOCK_NUMBER=<recent block> \
 *     TEST_ENV_FORK=<mainnet rpc> ./node_modules/.bin/hardhat test test/fork/release-3.5.0.js
 *
 * Tenderly vnet (`node scripts/create-tenderly-vnet.js -w` sets TENDERLY_PROVIDER_URL in .env):
 *   MOCHA_JOBS=1 TIMEOUT=1200000 ENABLE_OPTIMIZER=1 \
 *     ./node_modules/.bin/hardhat test --network tenderly test/fork/release-3.5.0.js
 *   The first run prints a snapshot id. Set TENDERLY_SNAPSHOT_ID to it so every later run starts from that state.
 *
 * After the mainnet deploy, comment out the tests above "Post-upgrade checks" and run the rest on a mainnet fork
 * from a block after the upgrade.
 */
const { ethers, network, nexus, tracer } = require('hardhat');
const { expect } = require('chai');
const { abis, addresses } = require('@nexusmutual/deployments');
const { setBalance, takeSnapshot, time } = require('@nomicfoundation/hardhat-network-helpers');
const {
  Addresses,
  deployCreate2,
  executeGovernorProposal,
  getFundedSigner,
  getImplementation,
  getTrancheId,
  refreshRedstoneFeed,
  revertToSnapshot,
  setNamespacedERC20Balance,
  setUSDCBalance,
} = require('./utils');
const { calculateCreate2Address, getDeploymentBytecode } = require('../../scripts/create2/deploy');
const deployments = require('../../release/3.5.0/config/deployments.json');

const { AbiCoder, MaxUint256, ZeroAddress, getAddress, keccak256, parseEther, parseUnits, toBeHex } = ethers;
const { AggregatorType, ContractIndexes, SwapKind } = nexus.constants;

const STAKING_POOL_PLACEHOLDER = '<StakingPool expectedAddress>';
const COVER_EXPIRATION_BUCKETS_SLOT = 10n; // activeCoverExpirationBuckets
const BUCKET_SIZE = 7n * 24n * 3600n;
// a 365-day cover bought late in the current bucket expires this many buckets ahead
const FURTHEST_BUCKET_OFFSET = 54n;
// active cover had no drift on mainnet when this was the last cover id (block 26,246,472)
const LONG_COVER_FROM_ID = 5665n;
const LONG_COVER_PERIOD = 364n * 24n * 3600n;
// share price of a pool seeded with 1.56M NXM (about all NXM): a first deposit mints sqrt(amount) shares
const MAX_PRICE_PER_SHARE = 125n * 10n ** 10n;

const IMMUTABLES = {
  StakingPool: ['stakingNFT', 'nxm', 'coverContract', 'tokenController', 'masterContract', 'stakingProducts'],
  Cover: [
    'registry',
    'claims',
    'pool',
    'tokenController',
    'coverProducts',
    'coverNFT',
    'stakingNFT',
    'stakingPoolFactory',
    'DOMAIN_SEPARATOR',
  ],
  Claims: ['registry', 'cover', 'coverNFT', 'coverProducts', 'assessments', 'pool', 'ramm'],
  TokenController: ['registry', 'token', 'stakingPoolFactory', 'stakingNFT', 'pool'],
  Governor: ['registry', 'tokenController'],
  SafeTracker: ['registry', 'safe', 'investmentLimit', 'usdc', 'aweth', 'debtUsdc', 'pool'],
  SwapOperator: ['registry', 'pool', 'cowSettlement', 'enzymeV4VaultProxyAddress', 'weth'],
  Registry: ['master', 'DOMAIN_SEPARATOR'],
};

const getLiveImplementations = async ctx => ({
  Registry: await getImplementation(ctx.registry.target),
  Governor: await getImplementation(ctx.governor.target),
  TokenController: await getImplementation(ctx.tokenController.target),
  Cover: await getImplementation(ctx.cover.target),
  Claims: await getImplementation(ctx.claims.target),
  SafeTracker: await getImplementation(ctx.safeTracker.target),
  SwapOperator: await getImplementation(ctx.swapOperator.target),
  StakingPool: await ctx.cover.stakingPoolImplementation(),
});

const getCoverAssetIds = async pool => {
  const coverAssetIds = [];
  for (const [assetId, asset] of (await pool.getAssets()).entries()) {
    if (asset.isCoverAsset) {
      coverAssetIds.push(assetId);
    }
  }
  return coverAssetIds;
};

const getStakingPools = async (stakingPoolFactory, stakingProducts) => {
  const count = Number(await stakingPoolFactory.stakingPoolCount());
  const poolIds = Array.from({ length: count }, (_, index) => index + 1); // starts from 1
  return Promise.all(
    poolIds.map(async poolId => ethers.getContractAt('StakingPool', await stakingProducts.stakingPool(poolId))),
  );
};

const findInflatedPools = async (stakingPoolFactory, stakingProducts) => {
  const stakingPools = await getStakingPools(stakingPoolFactory, stakingProducts);
  const pricesPerShare = await Promise.all(
    stakingPools.map(async stakingPool => {
      const stakeSharesSupply = await stakingPool.getStakeSharesSupply();
      return stakeSharesSupply === 0n ? 0n : (await stakingPool.getActiveStake()) / stakeSharesSupply;
    }),
  );

  const inflatedPools = [];
  for (const [index, pricePerShare] of pricesPerShare.entries()) {
    if (pricePerShare > MAX_PRICE_PER_SHARE) {
      inflatedPools.push({ poolId: index + 1, pricePerShare: pricePerShare.toString() });
    }
  }
  return inflatedPools;
};

const getExpirationBucketSlot = (assetId, bucketId) => {
  const abiCoder = AbiCoder.defaultAbiCoder();
  const assetSlot = keccak256(abiCoder.encode(['uint256', 'uint256'], [assetId, COVER_EXPIRATION_BUCKETS_SLOT]));
  return keccak256(abiCoder.encode(['uint256', 'bytes32'], [bucketId, assetSlot]));
};

const getExpirationBucketAmount = async (cover, assetId, bucketId) =>
  BigInt(await ethers.provider.getStorage(cover.target, getExpirationBucketSlot(assetId, bucketId)));

const getActiveCover = async (cover, pool) =>
  Promise.all(
    (await getCoverAssetIds(pool)).map(async assetId => {
      const { totalActiveCoverInAsset, lastBucketUpdateId } = await cover.activeCover(assetId);
      return { assetId, totalActiveCoverInAsset, lastBucketUpdateId };
    }),
  );

// same rollover as Cover._updateTotalActiveCoverAmount
const rollActiveCoverTo = async (cover, { assetId, totalActiveCoverInAsset, lastBucketUpdateId }, bucketId) => {
  let total = totalActiveCoverInAsset;
  if (total === 0n) {
    return total;
  }
  for (let id = lastBucketUpdateId + 1n; id <= bucketId; id++) {
    total -= await getExpirationBucketAmount(cover, assetId, id);
  }
  return total;
};

const getStoredState = async ctx => {
  const { registry, governor, cover, claims, tokenController, stakingPoolFactory, stakingProducts } = ctx;

  const stakingPools = await getStakingPools(stakingPoolFactory, stakingProducts);
  const poolStakes = await Promise.all(
    stakingPools.map(async (stakingPool, index) => ({
      poolId: index + 1,
      activeStake: (await stakingPool.getActiveStake()).toString(),
      stakeSharesSupply: (await stakingPool.getStakeSharesSupply()).toString(),
    })),
  );

  return {
    memberCount: Number(await registry.getMemberCount()),
    proposalCount: Number(await governor.proposalCount()),
    coverDataCount: Number(await cover.getCoverDataCount()),
    claimsCount: Number(await claims.getClaimsCount()),
    stakingPoolManager: await tokenController.getStakingPoolManager(1),
    poolStakes,
  };
};

const setStorageSlot = (address, slot, value) =>
  ethers.provider.send('hardhat_setStorageAt', [address, slot, toBeHex(value, 32)]);

describe('release v3.5.0', function () {
  before(async function () {
    // DOMAIN_SEPARATOR is set from block.chainid at deploy time
    expect((await ethers.provider.getNetwork()).chainId).to.equal(1n);

    // Get or revert snapshot if network is tenderly
    if (network.name === 'tenderly') {
      const { TENDERLY_SNAPSHOT_ID } = process.env;
      if (TENDERLY_SNAPSHOT_ID) {
        await revertToSnapshot(TENDERLY_SNAPSHOT_ID);
        console.info(`Reverted to snapshot ${TENDERLY_SNAPSHOT_ID}`);
      } else {
        const { snapshotId } = await takeSnapshot();
        console.info('Snapshot ID: ', snapshotId);
      }
    }

    const [deployer] = await ethers.getSigners();
    await setBalance(deployer.address, parseEther('1000'));

    // local ABIs decode this release's custom errors
    this.registry = await ethers.getContractAt('Registry', addresses.Registry);
    this.cover = await ethers.getContractAt('Cover', addresses.Cover);
    this.nxm = await ethers.getContractAt(abis.NXMToken, addresses.NXMToken);
    this.master = await ethers.getContractAt(abis.NXMaster, addresses.NXMaster);
    this.coverNFT = await ethers.getContractAt(abis.CoverNFT, addresses.CoverNFT);
    this.coverProducts = await ethers.getContractAt(abis.CoverProducts, addresses.CoverProducts);
    this.pool = await ethers.getContractAt(abis.Pool, addresses.Pool);
    this.safeTracker = await ethers.getContractAt('SafeTracker', addresses.SafeTracker);
    this.assessments = await ethers.getContractAt(abis.Assessments, addresses.Assessments);
    this.claims = await ethers.getContractAt('Claims', addresses.Claims);
    this.stakingNFT = await ethers.getContractAt(abis.StakingNFT, addresses.StakingNFT);
    this.stakingProducts = await ethers.getContractAt(abis.StakingProducts, addresses.StakingProducts);
    this.swapOperator = await ethers.getContractAt('SwapOperator', addresses.SwapOperator);
    this.tokenController = await ethers.getContractAt('TokenController', addresses.TokenController);
    this.individualClaims = await ethers.getContractAt('Claims', addresses.Claims);
    this.stakingPoolFactory = await ethers.getContractAt(abis.StakingPoolFactory, addresses.StakingPoolFactory);
    this.ramm = await ethers.getContractAt(abis.Ramm, addresses.Ramm);
    this.limitOrders = await ethers.getContractAt(abis.LimitOrders, addresses.LimitOrders);
    this.governor = await ethers.getContractAt('Governor', addresses.Governor);
    this.assessmentsViewer = await ethers.getContractAt(abis.Assessments, addresses.Assessments);
    this.coverViewer = await ethers.getContractAt(abis.CoverViewer, addresses.CoverViewer);
    this.stakingViewer = await ethers.getContractAt(abis.StakingViewer, addresses.StakingViewer);

    // External contracts
    this.coverBroker = await ethers.getContractAt(abis.CoverBroker, addresses.CoverBroker);

    // Token Mocks
    this.weth = await ethers.getContractAt('WETH9', Addresses.WETH_ADDRESS);
    this.cbBTC = await ethers.getContractAt('ERC20Mock', Addresses.CBBTC_ADDRESS);
    this.dai = await ethers.getContractAt('ERC20Mock', Addresses.DAI_ADDRESS);
    this.usdc = await ethers.getContractAt('ERC20Mock', Addresses.USDC_ADDRESS);
    this.stEth = await ethers.getContractAt('ERC20Mock', Addresses.STETH_ADDRESS);
    this.awEth = await ethers.getContractAt('ERC20Mock', Addresses.AWETH_ADDRESS);
    this.enzymeShares = await ethers.getContractAt('ERC20Mock', Addresses.ENZYMEV4_VAULT_PROXY_ADDRESS);
    this.weEth = await ethers.getContractAt('ERC20Mock', Addresses.WEETH_ADDRESS);

    Object.entries(addresses).forEach(([k, v]) => (tracer.nameTags[v] = `#[${k}]`));

    const boardSeats = await this.registry.ADVISORY_BOARD_SEATS();
    this.abMembers = [];
    for (let i = 1; i <= boardSeats; i++) {
      const address = await this.registry.getMemberAddressBySeat(i);
      this.abMembers.push(await getFundedSigner(address));
    }
  });

  it('no 1 year covers before the upgrade', async function () {
    const longCovers = [];
    const count = await this.cover.getCoverDataCount();
    for (let coverId = LONG_COVER_FROM_ID + 1n; coverId <= count; coverId++) {
      const { coverAsset, period } = await this.cover.getCoverData(coverId);
      if (period > LONG_COVER_PERIOD) {
        longCovers.push({ coverId: Number(coverId), coverAsset: Number(coverAsset), period: Number(period) });
      }
    }
    expect(longCovers).to.deep.equal([]);
  });

  it('no inflated staking pools before the upgrade', async function () {
    expect(await findInflatedPools(this.stakingPoolFactory, this.stakingProducts)).to.deep.equal([]);
  });

  it('snapshot stored state', async function () {
    this.storedState = await getStoredState(this);
    this.activeCoverBefore = await getActiveCover(this.cover, this.pool);
  });

  it('collect storage data before the upgrade', async function () {
    // the live ABIs: coverReInvestmentUSDC is renamed in this release
    const safeTracker = await ethers.getContractAt(abis.SafeTracker, addresses.SafeTracker);
    const swapOperator = await ethers.getContractAt(abis.SwapOperator, addresses.SwapOperator);
    const swapRequest = await swapOperator.swapRequest();

    this.beforeUpgrade = {
      safeTracker: {
        coverReInvestmentUSDC: await safeTracker.coverReInvestmentUSDC(),
        safe: await safeTracker.safe(),
        investmentLimit: await safeTracker.investmentLimit(),
        usdc: await safeTracker.usdc(),
        aweth: await safeTracker.aweth(),
        debtUsdc: await safeTracker.debtUsdc(),
        totalSupply: await safeTracker.totalSupply(),
        safeEthBalance: await ethers.provider.getBalance(await safeTracker.safe()),
      },
      swapOperator: {
        swapController: await swapOperator.swapController(),
        currentOrderUID: await swapOperator.currentOrderUID(),
        cowSettlement: await swapOperator.cowSettlement(),
        enzymeV4VaultProxyAddress: await swapOperator.enzymeV4VaultProxyAddress(),
        weth: await swapOperator.weth(),
        swapRequest: {
          fromAsset: swapRequest.fromAsset,
          toAsset: swapRequest.toAsset,
          fromAmount: swapRequest.fromAmount,
          toAmount: swapRequest.toAmount,
          swapKind: swapRequest.swapKind,
          deadline: swapRequest.deadline,
        },
      },
    };
  });

  it('deploy implementations', async function () {
    this.newImplementations = {};
    // the config lists the contracts in deploy order
    for (const [name, entry] of Object.entries(deployments)) {
      const constructorArgs = entry.constructorArgs.map(arg =>
        arg === STAKING_POOL_PLACEHOLDER ? this.newImplementations.StakingPool.target : arg,
      );

      const salt = entry.salt ?? 1; // default to 1 if actual salts are not yet available
      const bytecode = await getDeploymentBytecode({ contract: name, constructorArgs, libraries: {} });
      const address = getAddress(calculateCreate2Address(Addresses.CREATE2_FACTORY, salt, bytecode));

      if (entry.expectedAddress) {
        expect(address, `${name}: the salt and this build don't give expectedAddress`).to.equal(
          getAddress(entry.expectedAddress),
        );
      }

      if ((await ethers.provider.getCode(address)) !== '0x') {
        // already deployed on mainnet
        this.newImplementations[name] = await ethers.getContractAt(name, address);
      } else {
        console.warn(`${name}: no code at ${address}, deploying it on the fork`);
        this.newImplementations[name] = await deployCreate2(name, { salt, expectedAddress: address, constructorArgs });
      }
    }
  });

  it('new implementations keep the live immutables', async function () {
    const liveImplementations = await getLiveImplementations(this);

    for (const [name, getters] of Object.entries(IMMUTABLES)) {
      const liveImplementation = await ethers.getContractAt(name, liveImplementations[name]);
      const newImplementation = this.newImplementations[name];
      for (const getter of getters) {
        expect(await newImplementation[getter](), `${name}.${getter}`).to.equal(await liveImplementation[getter]());
      }
    }

    const { Cover, StakingPool } = this.newImplementations;
    expect(await Cover.stakingPoolImplementation()).to.equal(StakingPool.target);
  });

  it('execute the upgrade proposal', async function () {
    const { Registry, Claims, Cover, TokenController, Governor, SafeTracker, SwapOperator } = this.newImplementations;
    const registryProxy = await ethers.getContractAt('UpgradeableProxy', this.registry);

    const upgradeContract = (index, implementation) => ({
      target: this.registry,
      value: 0n,
      data: this.registry.interface.encodeFunctionData('upgradeContract', [index, implementation.target]),
    });

    const txs = [
      // first, so the new upgradeContract checks the other upgrades
      {
        target: this.registry,
        value: 0n,
        data: registryProxy.interface.encodeFunctionData('upgradeTo', [Registry.target]),
      },
      upgradeContract(ContractIndexes.C_CLAIMS, Claims),
      upgradeContract(ContractIndexes.C_COVER, Cover),
      upgradeContract(ContractIndexes.C_TOKEN_CONTROLLER, TokenController),
      upgradeContract(ContractIndexes.C_GOVERNOR, Governor),
      upgradeContract(ContractIndexes.C_SAFE_TRACKER, SafeTracker),
      upgradeContract(ContractIndexes.C_SWAP_OPERATOR, SwapOperator),
      // recalculateActiveCoverInAsset is public on the old Cover, so a call before the upgrade can store a wrong total
      ...(await getCoverAssetIds(this.pool)).map(assetId => ({
        target: this.cover,
        value: 0n,
        data: this.cover.interface.encodeFunctionData('recalculateActiveCoverInAsset', [assetId]),
      })),
    ];

    console.log(
      JSON.stringify(
        txs.map(({ target, value, data }) => ({ target: target.target ?? target, value: value.toString(), data })),
      ),
    );

    await executeGovernorProposal(this.governor, this.abMembers, txs, 'Release 3.5.0');
  });

  it('upgrade leaves stored state unchanged', async function () {
    const expected = { ...this.storedState, proposalCount: this.storedState.proposalCount + 1 };
    expect(await getStoredState(this)).to.deep.equal(expected);
  });

  it('upgrade recalculates active cover to the rolled over pre-upgrade totals', async function () {
    const currentBucketId = BigInt(await time.latest()) / BUCKET_SIZE;
    const activeCoverAfter = await getActiveCover(this.cover, this.pool);

    expect(activeCoverAfter.map(({ assetId }) => assetId)).to.deep.equal(
      this.activeCoverBefore.map(({ assetId }) => assetId),
    );

    for (const [i, before] of this.activeCoverBefore.entries()) {
      const expected = await rollActiveCoverTo(this.cover, before, currentBucketId);
      const actual = await rollActiveCoverTo(this.cover, activeCoverAfter[i], currentBucketId);
      expect(actual, `cover asset ${before.assetId}`).to.equal(expected);
    }
  });

  it('upgrade keeps the SafeTracker and SwapOperator storage', async function () {
    const { safeTracker: safeTrackerBefore, swapOperator: swapOperatorBefore } = this.beforeUpgrade;

    expect(await this.safeTracker.offchainInvestmentUSDC()).to.equal(safeTrackerBefore.coverReInvestmentUSDC);
    expect(await this.safeTracker.safe()).to.equal(safeTrackerBefore.safe);
    expect(await this.safeTracker.investmentLimit()).to.equal(safeTrackerBefore.investmentLimit);
    expect(await this.safeTracker.usdc()).to.equal(safeTrackerBefore.usdc);
    expect(await this.safeTracker.aweth()).to.equal(safeTrackerBefore.aweth);
    expect(await this.safeTracker.debtUsdc()).to.equal(safeTrackerBefore.debtUsdc);
    expect((await this.safeTracker.getAssets()).length).to.equal(0);

    expect(await this.swapOperator.swapController()).to.equal(swapOperatorBefore.swapController);
    expect(await this.swapOperator.currentOrderUID()).to.equal(swapOperatorBefore.currentOrderUID);
    expect(await this.swapOperator.cowSettlement()).to.equal(swapOperatorBefore.cowSettlement);
    expect(await this.swapOperator.enzymeV4VaultProxyAddress()).to.equal(swapOperatorBefore.enzymeV4VaultProxyAddress);
    expect(await this.swapOperator.weth()).to.equal(swapOperatorBefore.weth);

    const swapRequest = await this.swapOperator.swapRequest();
    expect(swapRequest.fromAsset).to.equal(swapOperatorBefore.swapRequest.fromAsset);
    expect(swapRequest.toAsset).to.equal(swapOperatorBefore.swapRequest.toAsset);
    expect(swapRequest.fromAmount).to.equal(swapOperatorBefore.swapRequest.fromAmount);
    expect(swapRequest.toAmount).to.equal(swapOperatorBefore.swapRequest.toAmount);
    expect(swapRequest.swapKind).to.equal(swapOperatorBefore.swapRequest.swapKind);
    expect(swapRequest.deadline).to.equal(swapOperatorBefore.swapRequest.deadline);
  });

  it('safe adds WETH and USDC to SafeTracker', async function () {
    const { safeTracker: safeTrackerBefore } = this.beforeUpgrade;
    const safe = safeTrackerBefore.safe;
    const { weth, usdc, pool } = this;

    // the old implementation counted the safe's weth and usdc implicitly, the new one only counts registered assets
    const safeWethBalance = await weth.balanceOf(safe);
    // the old implementation valued the safe's usdc and the offchain investment together, the new one separately
    const safeUsdc = await usdc.balanceOf(safe);
    const offchainUsdc = await this.safeTracker.offchainInvestmentUSDC();
    const oldUsdcValue = await pool.getEthForAsset(usdc, safeUsdc + offchainUsdc);
    const offchainUsdcValue = await pool.getEthForAsset(usdc, offchainUsdc);
    expect(await this.safeTracker.totalSupply()).to.equal(
      safeTrackerBefore.totalSupply - safeWethBalance - oldUsdcValue + offchainUsdcValue,
    );

    // funding the signer changes the safe eth balance which is part of the safe tracker balance
    const safeSigner = await getFundedSigner(safe);

    // weth is 1:1 to eth so the safe tracker is used as its own oracle (same as in the pool)
    await expect(this.safeTracker.connect(safeSigner).addAsset(weth, this.safeTracker))
      .to.emit(this.safeTracker, 'AssetAdded')
      .withArgs(weth.target, this.safeTracker.target);

    await expect(this.safeTracker.connect(safeSigner).addAsset(usdc, Addresses.CHAINLINK_USDC_ETH))
      .to.emit(this.safeTracker, 'AssetAdded')
      .withArgs(usdc.target, Addresses.CHAINLINK_USDC_ETH);

    const assets = await this.safeTracker.getAssets();
    expect(assets.length).to.equal(2);
    expect(assets[0].assetAddress).to.equal(weth.target);
    expect(assets[1].assetAddress).to.equal(usdc.target);
    expect(assets[0].isAbandoned).to.equal(false);
    expect(assets[1].isAbandoned).to.equal(false);

    // same usdc oracle as the pool, so the balance matches the pre-upgrade one apart from the safe eth balance change
    // and the safe's usdc now valued on its own
    const safeEthBalanceDiff = (await ethers.provider.getBalance(safe)) - safeTrackerBefore.safeEthBalance;
    const safeUsdcValue = await pool.getEthForAsset(usdc, safeUsdc);
    expect(await this.safeTracker.totalSupply()).to.equal(
      safeTrackerBefore.totalSupply + safeEthBalanceDiff - oldUsdcValue + offchainUsdcValue + safeUsdcValue,
    );
  });

  it('add weETH to the Pool assets', async function () {
    const transactions = [
      {
        target: this.pool,
        value: 0n,
        data: this.pool.interface.encodeFunctionData('addAsset', [
          Addresses.WEETH_ADDRESS,
          false, // isCoverAsset
          Addresses.CHAINLINK_WEETH_ETH,
          AggregatorType.ETH,
        ]),
      },
    ];

    await executeGovernorProposal(this.governor, this.abMembers, transactions, 'Add weETH to the Pool');
  });

  it('safe adds reUSDe to SafeTracker and reduces the offchain investment by 9M USDC', async function () {
    const reUsde = await ethers.getContractAt('ERC20Mock', Addresses.REUSDE_ADDRESS);
    const reUsdeNavOracle = await ethers.getContractAt('IReUSDeNavOracle', Addresses.REUSDE_NAV_ORACLE);
    const safe = await this.safeTracker.safe();

    const reUsdeAggregator = this.newImplementations.AggregatorReUSDe;
    const [, nav] = await reUsdeNavOracle.latestRoundData();

    // simulate the safe moving 9M USD of the offchain investment into reUSDe
    const movedUsdc = parseUnits('9000000', 6);
    const reUsdeAmount = (parseEther('9000000') * parseEther('1')) / nav;
    await setNamespacedERC20Balance(reUsde.target, safe, reUsdeAmount);
    expect(await reUsde.balanceOf(safe)).to.equal(reUsdeAmount);

    // funding the signer changes the safe eth balance, so it has to happen before the balance snapshot
    const safeSigner = await getFundedSigner(safe);

    const safeEthBalanceBefore = await ethers.provider.getBalance(safe);
    const offchainInvestmentBefore = await this.safeTracker.offchainInvestmentUSDC();
    const totalSupplyBefore = await this.safeTracker.totalSupply();
    const poolValueBefore = await this.pool.getPoolValueInEth();
    const newOffchainInvestment = offchainInvestmentBefore - movedUsdc;

    await expect(this.safeTracker.connect(safeSigner).addAsset(reUsde, reUsdeAggregator))
      .to.emit(this.safeTracker, 'AssetAdded')
      .withArgs(reUsde.target, reUsdeAggregator.target);

    await expect(this.safeTracker.connect(safeSigner).updateOffchainInvestmentUSDC(newOffchainInvestment))
      .to.emit(this.safeTracker, 'OffchainInvestmentUSDCUpdated')
      .withArgs(newOffchainInvestment);

    // asset registration
    const assets = await this.safeTracker.getAssets();
    expect(assets.length).to.equal(3);
    expect(assets[2].assetAddress).to.equal(reUsde.target);
    expect(assets[2].isAbandoned).to.equal(false);
    expect(await this.safeTracker.getAssetId(reUsde.target)).to.equal(2n);

    expect(await this.safeTracker.offchainInvestmentUSDC()).to.equal(newOffchainInvestment);

    // balance: the moved usdc value is replaced by the reUSDe value
    const reUsdeValueInEth = await this.safeTracker.getEthForAsset(reUsde.target, reUsdeAmount);
    const offchainValueBefore = await this.pool.getEthForAsset(Addresses.USDC_ADDRESS, offchainInvestmentBefore);
    const offchainValueAfter = await this.pool.getEthForAsset(Addresses.USDC_ADDRESS, newOffchainInvestment);
    // the impersonated safe pays gas in eth which is part of the safe balance
    const safeGasSpent = safeEthBalanceBefore - (await ethers.provider.getBalance(safe));
    const expectedTotalSupply =
      totalSupplyBefore - offchainValueBefore + offchainValueAfter + reUsdeValueInEth - safeGasSpent;

    const totalSupplyAfter = await this.safeTracker.totalSupply();
    expect(totalSupplyAfter).to.equal(expectedTotalSupply);
    expect(await this.safeTracker.balanceOf(this.pool)).to.equal(totalSupplyAfter);

    // pool value moves by exactly the safe tracker balance change
    const poolValueAfter = await this.pool.getPoolValueInEth();
    expect(poolValueAfter - poolValueBefore).to.equal(totalSupplyAfter - totalSupplyBefore);

    // 9M USD in reUSDe should be worth roughly the same as 9M USDC (within 1%)
    const movedUsdcValueInEth = offchainValueBefore - offchainValueAfter;
    const valueDiff =
      reUsdeValueInEth > movedUsdcValueInEth
        ? reUsdeValueInEth - movedUsdcValueInEth
        : movedUsdcValueInEth - reUsdeValueInEth;
    expect(valueDiff).to.be.lte(movedUsdcValueInEth / 100n);
  });

  /*
   * Post-upgrade checks
   * From here on, the tests also run on a mainnet fork after the deploy.
   */
  it('proxies use the new implementations', async function () {
    const liveImplementations = await getLiveImplementations(this);

    // proxied contracts only: AggregatorReUSDe is new and has no proxy
    for (const name of Object.keys(liveImplementations)) {
      // after the mainnet deploy, the addresses come from the release config
      const expectedAddress = this.newImplementations?.[name].target ?? deployments[name].expectedAddress;
      expect(expectedAddress, `${name}: no expectedAddress in the release config`).to.be.a('string');
      expect(liveImplementations[name], name).to.equal(getAddress(expectedAddress));
    }
  });

  it('no inflated staking pools after the upgrade', async function () {
    expect(await findInflatedPools(this.stakingPoolFactory, this.stakingProducts)).to.deep.equal([]);
  });

  it('recalculating active cover changes nothing', async function () {
    for (const assetId of await getCoverAssetIds(this.pool)) {
      // brings the stored total up to the current bucket
      await this.cover.updateTotalActiveCoverAmount(assetId);
      const totalActiveCover = await this.cover.totalActiveCoverInAsset(assetId);

      await this.cover.recalculateActiveCoverInAsset(assetId);

      expect(await this.cover.totalActiveCoverInAsset(assetId), `cover asset ${assetId}`).to.equal(totalActiveCover);
    }
  });

  it('recalculating active cover counts the furthest bucket', async function () {
    const [assetId] = await getCoverAssetIds(this.pool);
    const furthestBucketId = BigInt(await time.latest()) / BUCKET_SIZE + FURTHEST_BUCKET_OFFSET;
    const furthestBucketSlot = getExpirationBucketSlot(assetId, furthestBucketId);
    const bucketAmount = await getExpirationBucketAmount(this.cover, assetId, furthestBucketId);

    await this.cover.updateTotalActiveCoverAmount(assetId);
    const totalActiveCover = await this.cover.totalActiveCoverInAsset(assetId);

    // add 1 wei to the 54th bucket and check the recalc counts it
    await setStorageSlot(this.cover.target, furthestBucketSlot, bucketAmount + 1n);
    await this.cover.recalculateActiveCoverInAsset(assetId);
    expect(await this.cover.totalActiveCoverInAsset(assetId)).to.equal(totalActiveCover + 1n);

    // restore the bucket and the stored total
    await setStorageSlot(this.cover.target, furthestBucketSlot, bucketAmount);
    await this.cover.recalculateActiveCoverInAsset(assetId);
    expect(await this.cover.totalActiveCoverInAsset(assetId)).to.equal(totalActiveCover);
  });

  it('staking pools reject a deposit worth less than one share', async function () {
    let stakingPool;
    let pricePerShare;

    for (const candidate of await getStakingPools(this.stakingPoolFactory, this.stakingProducts)) {
      if ((await candidate.isPrivatePool()) || (await candidate.isHalted())) {
        continue;
      }

      await candidate.processExpirations(true);
      const stakeSharesSupply = await candidate.getStakeSharesSupply();

      if (stakeSharesSupply === 0n) {
        continue;
      }

      pricePerShare = (await candidate.getActiveStake()) / stakeSharesSupply;

      // choose a pool where a non-zero deposit can mint 0 shares (pricePerShare >= 2 wei)
      if (pricePerShare >= 2n) {
        stakingPool = candidate;
        break;
      }
    }

    expect(stakingPool, 'no public staking pool with a share price of 2 wei or more').to.not.equal(undefined);

    const [depositor] = this.abMembers;
    await this.nxm.connect(depositor).approve(this.tokenController, MaxUint256);
    const trancheId = getTrancheId(await time.latest()) + 1;
    const deposit = amount => stakingPool.connect(depositor).depositTo(amount, trancheId, 0, depositor.address);

    // deposit fails if the amount is less than the current price per share
    const depositBelowOneShare = deposit(pricePerShare - 1n);
    await expect(depositBelowOneShare).to.be.revertedWithCustomError(stakingPool, 'InsufficientDepositAmount');

    const stakeSharesSupplyBefore = await stakingPool.getStakeSharesSupply();
    await deposit(pricePerShare + 1n);

    expect(await stakingPool.getStakeSharesSupply()).to.equal(stakeSharesSupplyBefore + 1n);
    expect(await this.stakingNFT.ownerOf(await this.stakingNFT.totalSupply())).to.equal(depositor.address);
  });

  it('the SafeTracker counts WETH and USDC in the safe', async function () {
    const safe = await this.safeTracker.safe();

    // weth is 1:1 to eth so the safe tracker is used as its own oracle (same as in the pool)
    const wethOracle = await this.safeTracker.oracles(this.weth);
    expect(wethOracle.aggregator).to.equal(this.safeTracker.target);
    expect(wethOracle.assetDecimals).to.equal(18n);

    const usdcOracle = await this.safeTracker.oracles(this.usdc);
    expect(usdcOracle.aggregator).to.equal(Addresses.CHAINLINK_USDC_ETH);
    expect(usdcOracle.assetDecimals).to.equal(6n);

    // weth sent to the safe is counted 1:1
    const wethAmount = parseEther('10');
    const totalSupplyBefore = await this.safeTracker.totalSupply();
    const [deployer] = await ethers.getSigners();
    await this.weth.connect(deployer).deposit({ value: wethAmount });
    await this.weth.connect(deployer).transfer(safe, wethAmount);
    expect(await this.safeTracker.totalSupply()).to.equal(totalSupplyBefore + wethAmount);

    // usdc sent to the safe is counted using the chainlink usdc / eth oracle
    const usdcBalanceBefore = await this.usdc.balanceOf(safe);
    const usdcBalanceAfter = usdcBalanceBefore + parseUnits('100000', 6);
    await setUSDCBalance(this.usdc.target, safe, usdcBalanceAfter);
    expect(await this.safeTracker.totalSupply()).to.equal(
      totalSupplyBefore +
        wethAmount -
        (await this.safeTracker.getEthForAsset(this.usdc, usdcBalanceBefore)) +
        (await this.safeTracker.getEthForAsset(this.usdc, usdcBalanceAfter)),
    );
  });

  it('the SafeTracker values reUSDe in the safe with AggregatorReUSDe', async function () {
    const reUsde = await ethers.getContractAt('ERC20Mock', Addresses.REUSDE_ADDRESS);
    const reUsdeNavOracle = await ethers.getContractAt('IReUSDeNavOracle', Addresses.REUSDE_NAV_ORACLE);
    const ethUsdAggregator = await ethers.getContractAt('IEthUsdAggregator', Addresses.CHAINLINK_ETH_USD);
    const safe = await this.safeTracker.safe();

    // after the mainnet deploy, the address comes from the release config
    const aggregatorAddress =
      this.newImplementations?.AggregatorReUSDe.target ?? deployments.AggregatorReUSDe.expectedAddress;
    expect(aggregatorAddress, 'AggregatorReUSDe: no expectedAddress in the release config').to.be.a('string');
    const reUsdeAggregator = await ethers.getContractAt('AggregatorReUSDe', getAddress(aggregatorAddress));

    const [, nav] = await reUsdeNavOracle.latestRoundData();
    const ethUsd = await ethUsdAggregator.latestAnswer();
    expect(await reUsdeAggregator.decimals()).to.equal(18n);
    expect(await reUsdeAggregator.latestAnswer()).to.equal((nav * parseUnits('1', 8)) / ethUsd);

    const reUsdeOracle = await this.safeTracker.oracles(reUsde);
    expect(reUsdeOracle.aggregator).to.equal(reUsdeAggregator.target);
    expect(reUsdeOracle.assetDecimals).to.equal(18n);

    // reUSDe sent to the safe is counted using the aggregator
    const totalSupplyBefore = await this.safeTracker.totalSupply();
    const reUsdeBalanceBefore = await reUsde.balanceOf(safe);
    const reUsdeBalanceAfter = reUsdeBalanceBefore + parseEther('100000');
    await setNamespacedERC20Balance(reUsde.target, safe, reUsdeBalanceAfter);
    expect(await this.safeTracker.totalSupply()).to.equal(
      totalSupplyBefore -
        (await this.safeTracker.getEthForAsset(reUsde, reUsdeBalanceBefore)) +
        (await this.safeTracker.getEthForAsset(reUsde, reUsdeBalanceAfter)),
    );
  });

  it('the Pool has weETH as a non-cover asset', async function () {
    const weEthAsset = await this.pool.getAsset(await this.pool.getAssetId(this.weEth));
    expect(weEthAsset.assetAddress).to.equal(this.weEth.target);
    expect(weEthAsset.isCoverAsset).to.equal(false);
    expect(weEthAsset.isAbandoned).to.equal(false);

    const weEthOracle = await this.pool.oracles(this.weEth);
    expect(weEthOracle.aggregator).to.equal(Addresses.CHAINLINK_WEETH_ETH);
    expect(weEthOracle.aggregatorType).to.equal(AggregatorType.ETH);
    expect(weEthOracle.assetDecimals).to.equal(18n);
  });

  it('swap Enzyme vault shares for weETH using swapEnzymeVaultShareForAsset', async function () {
    const swapController = await getFundedSigner(await this.swapOperator.swapController());

    const fromAmount = parseEther('10');
    const sharesValueInEth = await this.pool.getEthForAsset(Addresses.ENZYMEV4_VAULT_PROXY_ADDRESS, fromAmount);
    const ethPerWeEth = await this.pool.getEthForAsset(Addresses.WEETH_ADDRESS, parseEther('1'));
    const expectedWeEth = (sharesValueInEth * parseEther('1')) / ethPerWeEth;
    const toAmountMin = (expectedWeEth * 99n) / 100n; // 1% slippage

    // the request must still be valid after the governor voting and timelock periods
    const governorDelay = (await this.governor.VOTING_PERIOD()) + (await this.governor.TIMELOCK_PERIOD());
    const deadline = (await time.latest()) + Number(governorDelay) + 24 * 3600;

    const swapRequest = {
      fromAsset: Addresses.ENZYMEV4_VAULT_PROXY_ADDRESS,
      toAsset: Addresses.WEETH_ADDRESS,
      fromAmount,
      toAmount: toAmountMin,
      swapKind: SwapKind.ExactInput,
      deadline,
    };

    const transactions = [
      {
        target: this.swapOperator,
        value: 0n,
        data: this.swapOperator.interface.encodeFunctionData('requestAssetSwap', [swapRequest]),
      },
    ];

    await executeGovernorProposal(this.governor, this.abMembers, transactions, 'Request Enzyme to weETH swap');

    const storedSwapRequest = await this.swapOperator.swapRequest();
    expect(storedSwapRequest.fromAsset).to.equal(Addresses.ENZYMEV4_VAULT_PROXY_ADDRESS);
    expect(storedSwapRequest.toAsset).to.equal(Addresses.WEETH_ADDRESS);

    // enzyme prices weETH through redstone which reverts on stale data after the governor time travel
    await refreshRedstoneFeed(Addresses.REDSTONE_MULTI_FEED_ADAPTER, 'weETH/ETH');

    const poolSharesBefore = await this.enzymeShares.balanceOf(this.pool);
    const poolWeEthBefore = await this.weEth.balanceOf(this.pool);
    const poolValueBefore = await this.pool.getPoolValueInEth();

    const tx = await this.swapOperator.connect(swapController).swapEnzymeVaultShareForAsset(fromAmount, toAmountMin);
    const receipt = await tx.wait();

    const swappedEvent = receipt.logs
      .filter(log => log.address === this.swapOperator.target)
      .map(log => this.swapOperator.interface.parseLog(log))
      .find(log => log?.name === 'Swapped');

    expect(swappedEvent.args.fromAsset).to.equal(Addresses.ENZYMEV4_VAULT_PROXY_ADDRESS);
    expect(swappedEvent.args.toAsset).to.equal(Addresses.WEETH_ADDRESS);
    expect(swappedEvent.args.fromAmount).to.equal(fromAmount);

    const weEthReceived = swappedEvent.args.toAmount;
    expect(weEthReceived).to.be.gte(toAmountMin);

    const poolSharesAfter = await this.enzymeShares.balanceOf(this.pool);
    const poolWeEthAfter = await this.weEth.balanceOf(this.pool);
    const poolValueAfter = await this.pool.getPoolValueInEth();

    expect(poolSharesAfter).to.equal(poolSharesBefore - fromAmount);
    expect(poolWeEthAfter).to.equal(poolWeEthBefore + weEthReceived);

    // nothing left behind in the SwapOperator
    expect(await this.enzymeShares.balanceOf(this.swapOperator)).to.equal(0n);
    expect(await this.weEth.balanceOf(this.swapOperator)).to.equal(0n);

    // swap request consumed and pool swap state cleared
    expect((await this.swapOperator.swapRequest()).fromAsset).to.equal(ZeroAddress);
    expect((await this.pool.assetInSwapOperator()).amount).to.equal(0n);

    // pool value should stay within 1% of the swapped value
    const poolValueDiff =
      poolValueBefore > poolValueAfter ? poolValueBefore - poolValueAfter : poolValueAfter - poolValueBefore;
    expect(poolValueDiff).to.be.lte(sharesValueInEth / 100n);
  });

  it('swap Enzyme vault shares for ETH using swapEnzymeVaultShareForAsset', async function () {
    const swapController = await getFundedSigner(await this.swapOperator.swapController());

    const fromAmount = parseEther('10');
    const sharesValueInEth = await this.pool.getEthForAsset(Addresses.ENZYMEV4_VAULT_PROXY_ADDRESS, fromAmount);
    const toAmountMin = (sharesValueInEth * 99n) / 100n; // 1% slippage

    // the request must still be valid after the governor voting and timelock periods
    const governorDelay = (await this.governor.VOTING_PERIOD()) + (await this.governor.TIMELOCK_PERIOD());
    const deadline = (await time.latest()) + Number(governorDelay) + 24 * 3600;

    const swapRequest = {
      fromAsset: Addresses.ENZYMEV4_VAULT_PROXY_ADDRESS,
      toAsset: Addresses.ETH,
      fromAmount,
      toAmount: toAmountMin,
      swapKind: SwapKind.ExactInput,
      deadline,
    };

    const transactions = [
      {
        target: this.swapOperator,
        value: 0n,
        data: this.swapOperator.interface.encodeFunctionData('requestAssetSwap', [swapRequest]),
      },
    ];

    await executeGovernorProposal(this.governor, this.abMembers, transactions, 'Request Enzyme to ETH swap');

    // ETH requests are stored as WETH, which is the asset Enzyme pays out
    const storedSwapRequest = await this.swapOperator.swapRequest();
    expect(storedSwapRequest.fromAsset).to.equal(Addresses.ENZYMEV4_VAULT_PROXY_ADDRESS);
    expect(storedSwapRequest.toAsset).to.equal(Addresses.WETH_ADDRESS);

    // enzyme prices weETH through redstone which reverts on stale data after the governor time travel
    await refreshRedstoneFeed(Addresses.REDSTONE_MULTI_FEED_ADAPTER, 'weETH/ETH');

    const poolSharesBefore = await this.enzymeShares.balanceOf(this.pool);
    const poolEthBefore = await ethers.provider.getBalance(this.pool);
    const poolWethBefore = await this.weth.balanceOf(this.pool);
    const poolValueBefore = await this.pool.getPoolValueInEth();

    const tx = await this.swapOperator.connect(swapController).swapEnzymeVaultShareForAsset(fromAmount, toAmountMin);
    const receipt = await tx.wait();

    const swappedEvent = receipt.logs
      .filter(log => log.address === this.swapOperator.target)
      .map(log => this.swapOperator.interface.parseLog(log))
      .find(log => log?.name === 'Swapped');

    expect(swappedEvent.args.fromAsset).to.equal(Addresses.ENZYMEV4_VAULT_PROXY_ADDRESS);
    expect(swappedEvent.args.toAsset).to.equal(Addresses.ETH);
    expect(swappedEvent.args.fromAmount).to.equal(fromAmount);

    const ethReceived = swappedEvent.args.toAmount;
    expect(ethReceived).to.be.gte(toAmountMin);

    const poolSharesAfter = await this.enzymeShares.balanceOf(this.pool);
    const poolEthAfter = await ethers.provider.getBalance(this.pool);
    const poolValueAfter = await this.pool.getPoolValueInEth();

    // weth is unwrapped and the pool receives plain ETH
    expect(poolSharesAfter).to.equal(poolSharesBefore - fromAmount);
    expect(poolEthAfter).to.equal(poolEthBefore + ethReceived);
    expect(await this.weth.balanceOf(this.pool)).to.equal(poolWethBefore);

    // nothing left behind in the SwapOperator
    expect(await this.enzymeShares.balanceOf(this.swapOperator)).to.equal(0n);
    expect(await this.weth.balanceOf(this.swapOperator)).to.equal(0n);
    expect(await ethers.provider.getBalance(this.swapOperator)).to.equal(0n);

    // swap request consumed and pool swap state cleared
    expect((await this.swapOperator.swapRequest()).fromAsset).to.equal(ZeroAddress);
    expect((await this.pool.assetInSwapOperator()).amount).to.equal(0n);

    // pool value should stay within 1% of the swapped value
    const poolValueDiff =
      poolValueBefore > poolValueAfter ? poolValueBefore - poolValueAfter : poolValueAfter - poolValueBefore;
    expect(poolValueDiff).to.be.lte(sharesValueInEth / 100n);
  });

  // TODO: re-enable once the basic functionality test fixes are merged
  // require('./basic-functionality-tests');
});
