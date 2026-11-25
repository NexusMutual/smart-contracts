// SPDX-License-Identifier: GPL-3.0-only

pragma solidity ^0.8.18;

contract STMockShortReturnToken {

  function decimals() external pure returns (uint8) {
    return 18;
  }

  // succeeds but returns 1 byte instead of 32, so decoding the return data fails in the caller
  function balanceOf(address) external pure returns (uint) {
    assembly {
      mstore(0, 1)
      return(31, 1)
    }
  }
}
