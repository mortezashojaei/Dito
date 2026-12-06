// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {OVERRIDE_FEE_FLAG, PoolKey, SwapParams} from "./Types.sol";

/// @notice Reference Uniswap v4 dynamic-fee hook for the "Cheaper hook" code challenge.
/// The fee cap and the extra fee live in separate slots, so every swap pays for two storage reads.
contract BaselineFeeHook {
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
        uint256 fee = uint256(key.fee) + extraFee;
        if (fee > maxFee) fee = maxFee;
        return (BaselineFeeHook.beforeSwap.selector, 0, uint24(fee) | OVERRIDE_FEE_FLAG);
    }
}
