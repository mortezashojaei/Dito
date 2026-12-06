// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {OVERRIDE_FEE_FLAG, PoolKey, SwapParams} from "./Types.sol";

/// @notice Same behaviour as BaselineFeeHook with both settings packed into one slot: one storage read.
contract PackedFeeHook {
    uint128 public maxFee;
    uint128 public extraFee;

    constructor(uint128 maxFee_, uint128 extraFee_) {
        maxFee = maxFee_;
        extraFee = extraFee_;
    }

    function beforeSwap(address, PoolKey calldata key, SwapParams calldata, bytes calldata)
        external
        view
        returns (bytes4, int256, uint24)
    {
        uint256 fee = uint256(key.fee) + extraFee;
        if (fee > maxFee) fee = maxFee;
        return (PackedFeeHook.beforeSwap.selector, 0, uint24(fee) | OVERRIDE_FEE_FLAG);
    }
}
