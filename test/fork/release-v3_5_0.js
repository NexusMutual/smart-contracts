/**
 * Release 3.5.0 deploy + upgrade rehearsal on a mainnet fork, followed by the basic functionality tests.
 * Both setups need chain id 1 and ENABLE_OPTIMIZER=1 (the CREATE2 addresses depend on the optimized bytecode).
 * MOCHA_JOBS=1 runs the tests in the main process: parallel workers ignore --network, print nothing until the file
 * ends and hide failing BigInt asserts.
 *
 * Local mainnet fork:
 *   MOCHA_JOBS=1 FORK_CHAIN_ID=1 TIMEOUT=1200000 ENABLE_OPTIMIZER=1 BLOCK_NUMBER=<recent block> \
 *     TEST_ENV_FORK=<mainnet rpc> ./node_modules/.bin/hardhat test test/fork/release-v3_5_0.js
 *
 * Tenderly vnet (`node scripts/create-tenderly-vnet.js -w` sets TENDERLY_PROVIDER_URL in .env):
 *   MOCHA_JOBS=1 TIMEOUT=1200000 ENABLE_OPTIMIZER=1 \
 *     ./node_modules/.bin/hardhat test --network tenderly test/fork/release-v3_5_0.js
 *   The first run prints a snapshot id. Set TENDERLY_SNAPSHOT_ID to it so every later run starts from that state.
 *
 * Run some checks alone with --grep, e.g. --grep "pre-upgrade checks" or --grep "post-upgrade checks|live state".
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
  revertToSnapshot,
} = require('./utils');
const { calculateCreate2Address, getDeploymentBytecode } = require('../../scripts/create2/deploy');
const deployments = require('../../release/3.5.0/config/deployments.json');

const { AbiCoder, MaxUint256, Wallet, ZeroAddress, keccak256, parseEther, toBeHex } = ethers;
const { ContractIndexes } = nexus.constants;

const STAKING_POOL_PLACEHOLDER = '<StakingPool expectedAddress>';
const REGISTRY_USED_FOR_JOINING_SLOT = 5n; // wasAddressUsedForJoining
const COVER_EXPIRATION_BUCKETS_SLOT = 10n; // activeCoverExpirationBuckets
const BUCKET_SIZE = 7n * 24n * 3600n;
// a 365-day cover bought late in the current bucket expires this many buckets ahead
const FURTHEST_BUCKET_OFFSET = 54n;
// active cover had no drift on mainnet when this was the last cover id (block 26,246,472)
const LONG_COVER_FROM_ID = 5665n;
const LONG_COVER_PERIOD = 364n * 24n * 3600n;
// share price of a pool seeded with 1.56M NXM (about all NXM): a first deposit mints sqrt(amount) shares
const MAX_PRICE_PER_SHARE = 125n * 10n ** 10n;
const LAST_MIGRATED_MEMBER_ID = 9424n;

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
  Registry: ['master', 'DOMAIN_SEPARATOR'],
};

const getLiveImplementations = async ctx => ({
  Registry: await getImplementation(ctx.registry.target),
  Governor: await getImplementation(ctx.governor.target),
  TokenController: await getImplementation(ctx.tokenController.target),
  Cover: await getImplementation(ctx.cover.target),
  Claims: await getImplementation(ctx.claims.target),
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

const getStoredState = async ctx => {
  const { registry, governor, cover, claims, tokenController, pool, stakingPoolFactory, stakingProducts } = ctx;
  const coverAssetIds = await getCoverAssetIds(pool);
  const totalActiveCover = await Promise.all(
    coverAssetIds.map(async assetId => ({
      assetId,
      totalActiveCover: (await cover.totalActiveCoverInAsset(assetId)).toString(),
    })),
  );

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
    totalActiveCover,
    poolStakes,
  };
};

const setStorageSlot = (address, slot, value) =>
  ethers.provider.send('hardhat_setStorageAt', [address, slot, toBeHex(value, 32)]);

const isUsedForJoining = async (registry, address) => {
  const slot = keccak256(
    AbiCoder.defaultAbiCoder().encode(['address', 'uint256'], [address, REGISTRY_USED_FOR_JOINING_SLOT]),
  );
  return BigInt(await ethers.provider.getStorage(registry.target, slot)) !== 0n;
};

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
    this.safeTracker = await ethers.getContractAt(abis.SafeTracker, addresses.SafeTracker);
    this.assessments = await ethers.getContractAt(abis.Assessments, addresses.Assessments);
    this.claims = await ethers.getContractAt('Claims', addresses.Claims);
    this.stakingNFT = await ethers.getContractAt(abis.StakingNFT, addresses.StakingNFT);
    this.stakingProducts = await ethers.getContractAt(abis.StakingProducts, addresses.StakingProducts);
    this.swapOperator = await ethers.getContractAt(abis.SwapOperator, addresses.SwapOperator);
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

    Object.entries(addresses).forEach(([k, v]) => (tracer.nameTags[v] = `#[${k}]`));

    const boardSeats = await this.registry.ADVISORY_BOARD_SEATS();
    this.abMembers = [];
    for (let i = 1; i <= boardSeats; i++) {
      const address = await this.registry.getMemberAddressBySeat(i);
      this.abMembers.push(await getFundedSigner(address));
    }
  });

  it('pre-upgrade checks - no 1 year covers', async function () {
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

  it('pre-upgrade checks - no inflated staking pools', async function () {
    expect(await findInflatedPools(this.stakingPoolFactory, this.stakingProducts)).to.deep.equal([]);
  });

  it('snapshot stored state', async function () {
    this.storedState = await getStoredState(this);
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
      const address = calculateCreate2Address(Addresses.CREATE2_FACTORY, salt, bytecode);

      if (entry.expectedAddress) {
        expect(address.toLowerCase(), `${name}: the salt and this build don't give expectedAddress`).to.equal(
          entry.expectedAddress.toLowerCase(),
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
    const stakingPoolImplementation = await Cover.stakingPoolImplementation();
    expect(stakingPoolImplementation.toLowerCase()).to.equal(StakingPool.target.toLowerCase());
  });

  it('execute the upgrade proposal', async function () {
    const { Registry, Claims, Cover, TokenController, Governor } = this.newImplementations;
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
    ];

    console.log(
      JSON.stringify(
        txs.map(({ target, value, data }) => ({ target: target.target ?? target, value: value.toString(), data })),
      ),
    );

    await executeGovernorProposal(this.governor, this.abMembers, txs, 'Release 3.5.0');
  });

  it('post-upgrade checks - proxies use the new implementations', async function () {
    const liveImplementations = await getLiveImplementations(this);

    for (const name of Object.keys(deployments)) {
      // run alone with --grep, the addresses come from the release config
      const expectedAddress = this.newImplementations?.[name].target ?? deployments[name].expectedAddress;
      expect(expectedAddress, `${name}: no expectedAddress in the release config`).to.be.a('string');
      expect(liveImplementations[name].toLowerCase(), name).to.equal(expectedAddress.toLowerCase());
    }
  });

  it('post-upgrade checks - no inflated staking pools', async function () {
    expect(await findInflatedPools(this.stakingPoolFactory, this.stakingProducts)).to.deep.equal([]);
  });

  it('upgrade leaves stored state unchanged', async function () {
    const expected = { ...this.storedState, proposalCount: this.storedState.proposalCount + 1 };
    expect(await getStoredState(this)).to.deep.equal(expected);
  });

  it('live state: recalculating active cover changes nothing', async function () {
    for (const assetId of await getCoverAssetIds(this.pool)) {
      // brings the stored total up to the current bucket
      await this.cover.updateTotalActiveCoverAmount(assetId);
      const totalActiveCover = await this.cover.totalActiveCoverInAsset(assetId);

      await this.cover.recalculateActiveCoverInAsset(assetId);

      expect(await this.cover.totalActiveCoverInAsset(assetId), `cover asset ${assetId}`).to.equal(totalActiveCover);
    }
  });

  it('live state: recalculating active cover counts the furthest bucket', async function () {
    const [assetId] = await getCoverAssetIds(this.pool);
    const furthestBucketId = BigInt(await time.latest()) / BUCKET_SIZE + FURTHEST_BUCKET_OFFSET;
    const abiCoder = AbiCoder.defaultAbiCoder();
    const assetSlot = keccak256(abiCoder.encode(['uint256', 'uint256'], [assetId, COVER_EXPIRATION_BUCKETS_SLOT]));
    const furthestBucketSlot = keccak256(abiCoder.encode(['uint256', 'bytes32'], [furthestBucketId, assetSlot]));
    const bucketAmount = BigInt(await ethers.provider.getStorage(this.cover.target, furthestBucketSlot));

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

  it('live state: advisory board members cannot switch', async function () {
    for (const abMember of this.abMembers) {
      await expect(
        this.registry.connect(abMember).switchTo(Wallet.createRandom().address),
      ).to.be.revertedWithCustomError(this.registry, 'AdvisoryBoardMemberCannotSwitch');
    }
  });

  it('live state: a migrated member cannot join again from its old address', async function () {
    const now = BigInt(await time.latest());
    let member;

    for (let memberId = 100n; memberId <= LAST_MIGRATED_MEMBER_ID; memberId++) {
      const address = await this.registry.getMemberAddress(memberId);
      const isMember = address !== ZeroAddress && (await this.registry.getMemberId(address)) === memberId;
      const isAdvisoryBoardMember = await this.registry.isAdvisoryBoardMember(address);
      const isLockedForVoting = (await this.nxm.isLockedForMV(address)) >= now;
      const wasUsedForJoining = await isUsedForJoining(this.registry, address);

      if (isMember && !isAdvisoryBoardMember && !isLockedForVoting && !wasUsedForJoining) {
        member = address;
        break;
      }
    }

    expect(member, 'no migrated member that can switch').to.be.a('string');

    // the switch moves the whole NXM balance with transferFrom
    const memberSigner = await getFundedSigner(member);
    await this.nxm.connect(memberSigner).approve(this.tokenController, MaxUint256);
    await this.registry.connect(memberSigner).switchTo(Wallet.createRandom().address);

    expect(await isUsedForJoining(this.registry, member)).to.equal(true);
    await expect(this.registry.join(member, '0x')).to.be.revertedWithCustomError(
      this.registry,
      'AddressAlreadyUsedForJoining',
    );
  });

  it('live state: staking pools reject a deposit worth less than one share', async function () {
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

  require('./basic-functionality-tests');
});
