// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

// Bit 22 of a v4 beforeSwap fee marks a dynamic-fee override.
uint24 constant OVERRIDE_FEE_FLAG = 0x400000;

struct PoolKey {
    address currency0;
    address currency1;
    uint24 fee;
    int24 tickSpacing;
    address hooks;
}

struct SwapParams {
    bool zeroForOne;
    int256 amountSpecified;
    uint160 sqrtPriceLimitX96;
}
