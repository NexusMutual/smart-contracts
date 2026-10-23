# Release 3.5.0: StakingPool, Cover, Claims, TokenController, Governor and Registry fixes

## Github PR

* [fix: bug fixes](https://github.com/NexusMutual/priv-smart-contracts/pull/4)

## Contracts to be upgraded

* StakingPool.sol
* Cover.sol
* Claims.sol
* TokenController.sol
* Governor.sol
* Registry.sol

## Contract deployment & verification

#### StakingPool.sol

* Find this salt first: Cover's constructor args need its address. Add `expectedAddress` and `salt` to this entry in `deployments.json`, then replace `<StakingPool expectedAddress>` in Cover's `constructorArgs`.
* Constructor Params
  * _stakingNFT = `0xcafea508a477D94c502c253A58239fb8F948e97f`
  * _token = `0xd7c49CEE7E9188cCa6AD8FF264C1DA2e69D4Cf3B`
  * _coverContract = `0xcafeac0fF5dA0A2777d915531bfA6B29d282Ee62`
  * _tokenController = `0x5407381b6c251cFd498ccD4A1d877739CB7960B8`
  * _master = `0x01BFd82675DBCc7762C84019cA518e701C0cD07e`
  * _stakingProducts = `0xcafea573fBd815B5f59e8049E71E554bde3477E4`
* Address brute force command
  * Address: TBD
  * Salt: TBD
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
  * _stakingPoolImplementation = the StakingPool address above (TBD)
  * _verifyingAddress = `0xcafeac0fF5dA0A2777d915531bfA6B29d282Ee62`
* Address brute force command
  * Address: TBD
  * Salt: TBD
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
  * Address: TBD
  * Salt: TBD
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
  * Address: TBD
  * Salt: TBD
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
  * Address: TBD
  * Salt: TBD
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

#### Registry.sol

* Constructor Params
  * _verifyingAddress = `0xcafea2c575550512582090AA06d0a069E7236b9e`
  * _master = `0x01BFd82675DBCc7762C84019cA518e701C0cD07e`
* Address brute force command
  * Address: TBD
  * Salt: TBD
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
