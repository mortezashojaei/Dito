// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {OVERRIDE_FEE_FLAG, PoolKey, SwapParams} from "./Types.sol";

/// @notice Solidity decodes a single packed storage snapshot.
contract PackedHook {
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
        uint256 snapshot;
        assembly { snapshot := sload(maxFee.slot) }
        uint128 cap = uint128(snapshot);
        uint128 extra = uint128(snapshot >> 128);
        uint128 fee = uint128(key.fee) + extra;
        if (fee > cap) fee = cap;
        return (PackedHook.beforeSwap.selector, 0, uint24(fee) | OVERRIDE_FEE_FLAG);
    }
}
