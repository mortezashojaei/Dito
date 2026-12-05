// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {OVERRIDE_FEE_FLAG, PoolKey, SwapParams} from "./Types.sol";

/// @notice Two storage reads: the fee cap and the extra fee live in separate slots.
contract BaselineHook {
    uint256 public maxFee;
    uint256 public extraFee;

    constructor(uint128 maxFee_, uint128 extraFee_) {
        maxFee = maxFee_;
        extraFee = extraFee_;
    }

    function beforeSwap(address, PoolKey calldata key, SwapParams calldata, bytes calldata)
        external
        view
        returns (bytes4, int256, uint24)
    {
        uint128 cap;
        uint128 extra;
        assembly {
            cap := sload(maxFee.slot)
            extra := sload(extraFee.slot)
        }
        uint128 fee = uint128(key.fee) + extra;
        if (fee > cap) fee = cap;
        return (BaselineHook.beforeSwap.selector, 0, uint24(fee) | OVERRIDE_FEE_FLAG);
    }
}
