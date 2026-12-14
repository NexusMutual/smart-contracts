# Release 3.5.0: SafeTracker, SwapOperator, reUSDe aggregator and bug fixes

## Github PR

* [feat: add dynamic asset tracking to the SafeTracker](https://github.com/NexusMutual/smart-contracts/pull/1533)
* [feat: add other assets for enzyme swap](https://github.com/NexusMutual/smart-contracts/pull/1531)
* [fix: bug fixes](https://github.com/NexusMutual/priv-smart-contracts/pull/4)

## Contracts to be upgraded

* StakingPool.sol
* Cover.sol
* Claims.sol
* TokenController.sol
* Governor.sol
* SafeTracker.sol
* SwapOperator.sol
* Registry.sol

## New contracts

* AggregatorReUSDe.sol

## Contract deployment & verification

#### StakingPool.sol

* Constructor Params
  * _stakingNFT = `0xcafea508a477D94c502c253A58239fb8F948e97f`
  * _token = `0xd7c49CEE7E9188cCa6AD8FF264C1DA2e69D4Cf3B`
  * _coverContract = `0xcafeac0fF5dA0A2777d915531bfA6B29d282Ee62`
  * _tokenController = `0x5407381b6c251cFd498ccD4A1d877739CB7960B8`
  * _master = `0x01BFd82675DBCc7762C84019cA518e701C0cD07e`
  * _stakingProducts = `0xcafea573fBd815B5f59e8049E71E554bde3477E4`
* Address brute force command
  * Address: `0xcafeabFC0a4A6D30c8549A70E2c00e54E463a1aA`
  * Salt: 10515765
```bash
ENABLE_OPTIMIZER=1 node scripts/create2/find-salt.js \
  -t cafea \
  -f 0xfac7011663910F75CbE1E25539ec2D7529f93C3F \
  -c "$(jq -c '.StakingPool.constructorArgs' release/3.5.0/config/deployments.json)" \
  StakingPool
```
* Deploy command
  * replace the baseGasFee parameter (-b 0.5) with the [current gwei gas price](https://etherscan.io/gastracker)
```bash
HARDHAT_NETWORK=mainnet ENABLE_OPTIMIZER=1 node scripts/create2/deploy.js \
  -f 0xfac7011663910F75CbE1E25539ec2D7529f93C3F \
  -c "$(jq -c '.StakingPool.constructorArgs' release/3.5.0/config/deployments.json)" \
  -a "$(jq -r '.StakingPool.expectedAddress' release/3.5.0/config/deployments.json)" \
  -s "$(jq -r '.StakingPool.salt'            release/3.5.0/config/deployments.json)" \
  -k -p 1 -b 0.5 StakingPool
```
* Verify command
```bash
ENABLE_OPTIMIZER=1 npx hardhat verify --network mainnet \
  "$(jq -r '.StakingPool.expectedAddress' release/3.5.0/config/deployments.json)" \
  $(jq -r '.StakingPool.constructorArgs | .[]' release/3.5.0/config/deployments.json | xargs -I {} echo '"{}"' | xargs) \
  --contract contracts/modules/staking/StakingPool.sol:StakingPool
```

#### Cover.sol

* Constructor Params
  * _registry = `0xcafea2c575550512582090AA06d0a069E7236b9e`
  * _stakingPoolImplementation = `0xcafeabFC0a4A6D30c8549A70E2c00e54E463a1aA`
  * _verifyingAddress = `0xcafeac0fF5dA0A2777d915531bfA6B29d282Ee62`
* Address brute force command
  * Address: `0xcafeaDAB0d318ae5129D230F25f8b740bF812B8e`
  * Salt: 17236832
```bash
ENABLE_OPTIMIZER=1 node scripts/create2/find-salt.js \
  -t cafea \
  -f 0xfac7011663910F75CbE1E25539ec2D7529f93C3F \
  -c "$(jq -c '.Cover.constructorArgs' release/3.5.0/config/deployments.json)" \
  Cover
```
* Deploy command
  * replace the baseGasFee parameter (-b 0.5) with the [current gwei gas price](https://etherscan.io/gastracker)
```bash
HARDHAT_NETWORK=mainnet ENABLE_OPTIMIZER=1 node scripts/create2/deploy.js \
  -f 0xfac7011663910F75CbE1E25539ec2D7529f93C3F \
  -c "$(jq -c '.Cover.constructorArgs' release/3.5.0/config/deployments.json)" \
  -a "$(jq -r '.Cover.expectedAddress' release/3.5.0/config/deployments.json)" \
  -s "$(jq -r '.Cover.salt'            release/3.5.0/config/deployments.json)" \
  -k -p 1 -b 0.5 Cover
```
* Verify command
```bash
ENABLE_OPTIMIZER=1 npx hardhat verify --network mainnet \
  "$(jq -r '.Cover.expectedAddress' release/3.5.0/config/deployments.json)" \
  $(jq -r '.Cover.constructorArgs | .[]' release/3.5.0/config/deployments.json | xargs -I {} echo '"{}"' | xargs) \
  --contract contracts/modules/cover/Cover.sol:Cover
```

#### Claims.sol

* Constructor Params
  * _registry = `0xcafea2c575550512582090AA06d0a069E7236b9e`
* Address brute force command
  * Address: `0xcafeaAcB2207FdaaE105Dda9A669Aaf7aC61BB7E`
  * Salt: 49349988
```bash
ENABLE_OPTIMIZER=1 node scripts/create2/find-salt.js \
  -t cafea \
  -f 0xfac7011663910F75CbE1E25539ec2D7529f93C3F \
  -c "$(jq -c '.Claims.constructorArgs' release/3.5.0/config/deployments.json)" \
  Claims
```
* Deploy command
  * replace the baseGasFee parameter (-b 0.5) with the [current gwei gas price](https://etherscan.io/gastracker)
```bash
HARDHAT_NETWORK=mainnet ENABLE_OPTIMIZER=1 node scripts/create2/deploy.js \
  -f 0xfac7011663910F75CbE1E25539ec2D7529f93C3F \
  -c "$(jq -c '.Claims.constructorArgs' release/3.5.0/config/deployments.json)" \
  -a "$(jq -r '.Claims.expectedAddress' release/3.5.0/config/deployments.json)" \
  -s "$(jq -r '.Claims.salt'            release/3.5.0/config/deployments.json)" \
  -k -p 1 -b 0.5 Claims
```
* Verify command
```bash
ENABLE_OPTIMIZER=1 npx hardhat verify --network mainnet \
  "$(jq -r '.Claims.expectedAddress' release/3.5.0/config/deployments.json)" \
  $(jq -r '.Claims.constructorArgs | .[]' release/3.5.0/config/deployments.json | xargs -I {} echo '"{}"' | xargs) \
  --contract contracts/modules/assessment/Claims.sol:Claims
```

#### TokenController.sol

* Constructor Params
  * _registry = `0xcafea2c575550512582090AA06d0a069E7236b9e`
* Address brute force command
  * Address: `0xcafea0176e125b0D10B9c01417822ce5C4E91A47`
  * Salt: 37383375
```bash
ENABLE_OPTIMIZER=1 node scripts/create2/find-salt.js \
  -t cafea \
  -f 0xfac7011663910F75CbE1E25539ec2D7529f93C3F \
  -c "$(jq -c '.TokenController.constructorArgs' release/3.5.0/config/deployments.json)" \
  TokenController
```
* Deploy command
  * replace the baseGasFee parameter (-b 0.5) with the [current gwei gas price](https://etherscan.io/gastracker)
```bash
HARDHAT_NETWORK=mainnet ENABLE_OPTIMIZER=1 node scripts/create2/deploy.js \
  -f 0xfac7011663910F75CbE1E25539ec2D7529f93C3F \
  -c "$(jq -c '.TokenController.constructorArgs' release/3.5.0/config/deployments.json)" \
  -a "$(jq -r '.TokenController.expectedAddress' release/3.5.0/config/deployments.json)" \
  -s "$(jq -r '.TokenController.salt'            release/3.5.0/config/deployments.json)" \
  -k -p 1 -b 0.5 TokenController
```
* Verify command
```bash
ENABLE_OPTIMIZER=1 npx hardhat verify --network mainnet \
  "$(jq -r '.TokenController.expectedAddress' release/3.5.0/config/deployments.json)" \
  $(jq -r '.TokenController.constructorArgs | .[]' release/3.5.0/config/deployments.json | xargs -I {} echo '"{}"' | xargs) \
  --contract contracts/modules/token/TokenController.sol:TokenController
```

#### Governor.sol

* Constructor Params
  * _registry = `0xcafea2c575550512582090AA06d0a069E7236b9e`
* Address brute force command
  * Address: `0xcafeabc4E6892053E5AD816eDb3D0f4d0cD6Fe91`
  * Salt: 150992600
```bash
ENABLE_OPTIMIZER=1 node scripts/create2/find-salt.js \
  -t cafea \
  -f 0xfac7011663910F75CbE1E25539ec2D7529f93C3F \
  -c "$(jq -c '.Governor.constructorArgs' release/3.5.0/config/deployments.json)" \
  Governor
```
* Deploy command
  * replace the baseGasFee parameter (-b 0.5) with the [current gwei gas price](https://etherscan.io/gastracker)
```bash
HARDHAT_NETWORK=mainnet ENABLE_OPTIMIZER=1 node scripts/create2/deploy.js \
  -f 0xfac7011663910F75CbE1E25539ec2D7529f93C3F \
  -c "$(jq -c '.Governor.constructorArgs' release/3.5.0/config/deployments.json)" \
  -a "$(jq -r '.Governor.expectedAddress' release/3.5.0/config/deployments.json)" \
  -s "$(jq -r '.Governor.salt'            release/3.5.0/config/deployments.json)" \
  -k -p 1 -b 0.5 Governor
```
* Verify command
```bash
ENABLE_OPTIMIZER=1 npx hardhat verify --network mainnet \
  "$(jq -r '.Governor.expectedAddress' release/3.5.0/config/deployments.json)" \
  $(jq -r '.Governor.constructorArgs | .[]' release/3.5.0/config/deployments.json | xargs -I {} echo '"{}"' | xargs) \
  --contract contracts/modules/governance/Governor.sol:Governor
```

#### SafeTracker.sol

* Constructor Params
  * _registry = `0xcafea2c575550512582090AA06d0a069E7236b9e`
  * _investmentLimit = `25000000000000`
  * _safe = `0x51ad1265C8702c9e96Ea61Fe4088C2e22eD4418e`
  * _usdc = `0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48`
  * _aweth = `0x4d5F47FA6A74757f35C14fD3a6Ef8E3C9BC514E8`
  * _debtUsdc = `0x72E95b8931767C79bA4EeE721354d6E99a61D004`
* Address brute force command
  * Address: `0xcafeaB1Fa6A87ecE2AbF646Daa7fa749A06e1200`
  * Salt: 51974216
```bash
ENABLE_OPTIMIZER=1 node scripts/create2/find-salt.js \
  -t cafea \
  -f 0xfac7011663910F75CbE1E25539ec2D7529f93C3F \
  -c "$(jq -c '.SafeTracker.constructorArgs' release/3.5.0/config/deployments.json)" \
  SafeTracker
```
* Deploy command
  * replace the baseGasFee parameter (-b 0.5) with the [current gwei gas price](https://etherscan.io/gastracker)
```bash
HARDHAT_NETWORK=mainnet ENABLE_OPTIMIZER=1 node scripts/create2/deploy.js \
  -f 0xfac7011663910F75CbE1E25539ec2D7529f93C3F \
  -c "$(jq -c '.SafeTracker.constructorArgs' release/3.5.0/config/deployments.json)" \
  -a "$(jq -r '.SafeTracker.expectedAddress' release/3.5.0/config/deployments.json)" \
  -s "$(jq -r '.SafeTracker.salt'            release/3.5.0/config/deployments.json)" \
  -k -p 1 -b 0.5 SafeTracker
```
* Verify command
```bash
ENABLE_OPTIMIZER=1 npx hardhat verify --network mainnet \
  "$(jq -r '.SafeTracker.expectedAddress' release/3.5.0/config/deployments.json)" \
  $(jq -r '.SafeTracker.constructorArgs | .[]' release/3.5.0/config/deployments.json | xargs -I {} echo '"{}"' | xargs) \
  --contract contracts/modules/capital/SafeTracker.sol:SafeTracker
```

#### SwapOperator.sol

* Constructor Params
  * _registryAddress = `0xcafea2c575550512582090AA06d0a069E7236b9e`
  * _cowSettlement = `0x9008D19f58AAbD9eD0D60971565AA8510560ab41`
  * _enzymeV4VaultProxyAddress = `0x27F23c710dD3d878FE9393d93465FeD1302f2EbD`
  * _weth = `0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2`
* Address brute force command
  * Address: `0xcafea2aFfacB0B0d6ec94377E5c7dBaC2bbfa91d`
  * Salt: 65741081
```bash
ENABLE_OPTIMIZER=1 node scripts/create2/find-salt.js \
  -t cafea \
  -f 0xfac7011663910F75CbE1E25539ec2D7529f93C3F \
  -c "$(jq -c '.SwapOperator.constructorArgs' release/3.5.0/config/deployments.json)" \
  SwapOperator
```
* Deploy command
  * replace the baseGasFee parameter (-b 0.5) with the [current gwei gas price](https://etherscan.io/gastracker)
```bash
HARDHAT_NETWORK=mainnet ENABLE_OPTIMIZER=1 node scripts/create2/deploy.js \
  -f 0xfac7011663910F75CbE1E25539ec2D7529f93C3F \
  -c "$(jq -c '.SwapOperator.constructorArgs' release/3.5.0/config/deployments.json)" \
  -a "$(jq -r '.SwapOperator.expectedAddress' release/3.5.0/config/deployments.json)" \
  -s "$(jq -r '.SwapOperator.salt'            release/3.5.0/config/deployments.json)" \
  -k -p 1 -b 0.5 SwapOperator
```
* Verify command
```bash
ENABLE_OPTIMIZER=1 npx hardhat verify --network mainnet \
  "$(jq -r '.SwapOperator.expectedAddress' release/3.5.0/config/deployments.json)" \
  $(jq -r '.SwapOperator.constructorArgs | .[]' release/3.5.0/config/deployments.json | xargs -I {} echo '"{}"' | xargs) \
  --contract contracts/modules/capital/SwapOperator.sol:SwapOperator
```

#### AggregatorReUSDe.sol

* Constructor Params
  * _navOracle = `0x7844441f13C61CBD3d297F5d2D7fcaBf17f0b843`
  * _ethUsdAggregator = `0x5f4eC3Df9cbd43714FE2740f5E3616155c5b8419`
* Address brute force command
  * Address: `0xcafea4CeCbE0aF48E013Ce1fc3332c8e29e5b23f`
  * Salt: 264587111
```bash
ENABLE_OPTIMIZER=1 node scripts/create2/find-salt.js \
  -t cafea \
  -f 0xfac7011663910F75CbE1E25539ec2D7529f93C3F \
  -c "$(jq -c '.AggregatorReUSDe.constructorArgs' release/3.5.0/config/deployments.json)" \
  AggregatorReUSDe
```
* Deploy command
  * replace the baseGasFee parameter (-b 0.5) with the [current gwei gas price](https://etherscan.io/gastracker)
```bash
HARDHAT_NETWORK=mainnet ENABLE_OPTIMIZER=1 node scripts/create2/deploy.js \
  -f 0xfac7011663910F75CbE1E25539ec2D7529f93C3F \
  -c "$(jq -c '.AggregatorReUSDe.constructorArgs' release/3.5.0/config/deployments.json)" \
  -a "$(jq -r '.AggregatorReUSDe.expectedAddress' release/3.5.0/config/deployments.json)" \
  -s "$(jq -r '.AggregatorReUSDe.salt'            release/3.5.0/config/deployments.json)" \
  -k -p 1 -b 0.5 AggregatorReUSDe
```
* Verify command
```bash
ENABLE_OPTIMIZER=1 npx hardhat verify --network mainnet \
  "$(jq -r '.AggregatorReUSDe.expectedAddress' release/3.5.0/config/deployments.json)" \
  $(jq -r '.AggregatorReUSDe.constructorArgs | .[]' release/3.5.0/config/deployments.json | xargs -I {} echo '"{}"' | xargs) \
  --contract contracts/modules/capital/AggregatorReUSDe.sol:AggregatorReUSDe
```

#### Registry.sol

* Constructor Params
  * _verifyingAddress = `0xcafea2c575550512582090AA06d0a069E7236b9e`
  * _master = `0x01BFd82675DBCc7762C84019cA518e701C0cD07e`
* Address brute force command
  * Address: `0xcafea1b8A2304f41B32A837bDd1CE7407523BD9c`
  * Salt: 95860411
```bash
ENABLE_OPTIMIZER=1 node scripts/create2/find-salt.js \
  -t cafea \
  -f 0xfac7011663910F75CbE1E25539ec2D7529f93C3F \
  -c "$(jq -c '.Registry.constructorArgs' release/3.5.0/config/deployments.json)" \
  Registry
```
* Deploy command
  * replace the baseGasFee parameter (-b 0.5) with the [current gwei gas price](https://etherscan.io/gastracker)
```bash
HARDHAT_NETWORK=mainnet ENABLE_OPTIMIZER=1 node scripts/create2/deploy.js \
  -f 0xfac7011663910F75CbE1E25539ec2D7529f93C3F \
  -c "$(jq -c '.Registry.constructorArgs' release/3.5.0/config/deployments.json)" \
  -a "$(jq -r '.Registry.expectedAddress' release/3.5.0/config/deployments.json)" \
  -s "$(jq -r '.Registry.salt'            release/3.5.0/config/deployments.json)" \
  -k -p 1 -b 0.5 Registry
```
* Verify command
```bash
ENABLE_OPTIMIZER=1 npx hardhat verify --network mainnet \
  "$(jq -r '.Registry.expectedAddress' release/3.5.0/config/deployments.json)" \
  $(jq -r '.Registry.constructorArgs | .[]' release/3.5.0/config/deployments.json | xargs -I {} echo '"{}"' | xargs) \
  --contract contracts/modules/governance/Registry.sol:Registry
```

## Governor proposal

A single proposal with the following transactions, in this order:

1. `Registry.upgradeTo(<Registry address>)` on the Registry proxy, first, so the new `upgradeContract` checks the other upgrades
2. `Registry.upgradeContract(index, <implementation address>)` for Claims, Cover, TokenController, Governor, SafeTracker and SwapOperator
3. `Cover.recalculateActiveCoverInAsset(assetId)` for every cover asset (`Pool.getAssets()` entries with `isCoverAsset == true`)

`recalculateActiveCoverInAsset` is public on the live Cover implementation, which has the COV-2 bug.
A call made between now and the upgrade can store a wrong active cover total that the upgrade alone doesn't repair,
so the totals are recalculated with the fixed implementation in the same transaction as the upgrade.

The release fork test (`test/fork/release-3.5.0.js`) builds this transaction list and prints it as JSON.
Build the live proposal from the fork test output, run against a fork of the block right before submission.

## Operations

### Enzyme vault share redemptions (weETH and other assets)

`swapRequest.toAmount` only bounds the amount of the output asset received, not the ETH value the Pool counts.
The value is preserved only if the Pool's Enzyme vault share oracle, Enzyme's internal valuation (Redstone for weETH)
and the Pool's oracle for the output asset (Chainlink weETH/ETH) agree. Divergence between them shifts the Pool value by
the divergence percentage on the swapped amount.

For every live redemption:

* Before submitting the swap request proposal, compare the weETH/ETH rate of the Chainlink feed used by the Pool with
  the Redstone weETH/ETH feed used by Enzyme. Don't propose if they diverge by more than the accepted slippage.
* Derive `toAmount` from `Pool.getEthForAsset(enzymeVault, fromAmount)` converted to the output asset with
  `Pool.getEthForAsset(outputAsset, 1 unit)`, minus the accepted slippage (the fork test uses 1%).
* Before executing the swap, repeat the feed comparison, since the voting and timelock periods have passed.
* Record `Pool.getPoolValueInEth()` right before and right after the swap. The difference must stay within 1% of the
  swapped value, the same check the release fork test makes. Investigate any larger difference before the next swap.

### Admitting swappable Pool assets

SwapOperator returns the swapped assets to the Pool before `Pool.clearSwapAssetAmount` clears the in-transit amount
(`closeOrder`, `swapETHForEnzymeVaultShare`, `swapEnzymeVaultShareForAsset`). During the return transfer the Pool value
counts the same value twice. The current assets have no transfer callbacks, so this window can't be observed.

Before adding any asset to the Pool that can be swapped or paid out, check that it:

* has no transfer hooks or callbacks to the sender, the receiver or third parties (e.g. ERC-777, ERC-1363, ERC-677
  `transferAndCall`, rebasing or fee on transfer logic that calls out)
* is not upgradeable, or is upgradeable only by a party trusted not to add such behaviour later
* returns standard ABI encoded data from `balanceOf`, `transfer` and `transferFrom`
