// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {TestBase} from "./Vm.sol";
import {SatChecker} from "../src/checkers/SatChecker.sol";
import {ColoringChecker} from "../src/checkers/ColoringChecker.sol";
import {BreakChecker} from "../src/checkers/BreakChecker.sol";
import {TourChecker} from "../src/checkers/TourChecker.sol";
import {LeakyToken} from "../src/examples/LeakyToken.sol";
import {BaselineFeeHook} from "../src/examples/BaselineFeeHook.sol";
import {PackedFeeHook} from "../src/examples/PackedFeeHook.sol";
import {PoolKey, SwapParams} from "../src/examples/Types.sol";

contract CheckersTest is TestBase {
    function test_satCountsUnsatisfiedClauses() public {
        SatChecker sat = new SatChecker();
        // (x1 or x2) and (not x1 or x3) and (not x2 or not x3)
        int256[] memory lits = new int256[](9);
        (lits[0], lits[1], lits[2]) = (1, 2, 0);
        (lits[3], lits[4], lits[5]) = (-1, 3, 0);
        (lits[6], lits[7], lits[8]) = (-2, -3, 0);
        bytes memory spec = abi.encode(uint256(3), lits, uint256(0));
        // x1 = 1, x2 = 0, x3 = 1  -> bits 0b101
        (bool ok, uint256 score) = sat.verify(0, spec, address(0), abi.encode(hex"05"));
        assertTrue(ok, "satisfying");
        assertEq(score, 0, "zero unsat");
        (ok, score) = sat.verify(0, spec, address(0), abi.encode(hex"07"));
        assertTrue(!ok, "all true breaks clause 3");
        assertEq(score, 1, "one unsat");
        (ok,) = sat.verify(0, spec, address(0), abi.encode(hex""));
        assertTrue(!ok, "short assignment");
    }

    function test_coloringCountsColors() public {
        ColoringChecker coloring = new ColoringChecker();
        uint256[] memory edges = new uint256[](6); // triangle
        (edges[0], edges[1], edges[2], edges[3], edges[4], edges[5]) = (0, 1, 1, 2, 2, 0);
        bytes memory spec = abi.encode(uint256(3), edges, uint256(3));
        (bool ok, uint256 score) = coloring.verify(0, spec, address(0), abi.encode(hex"000102"));
        assertTrue(ok, "proper");
        assertEq(score, 3, "three colors");
        (ok,) = coloring.verify(0, spec, address(0), abi.encode(hex"000100"));
        assertTrue(!ok, "conflict");
    }

    function test_tourLegIsFlooredEuclidean() public {
        TourChecker tour = new TourChecker();
        assertEq(tour.leg(0, 0, 3, 4), 5, "3-4-5");
        assertEq(tour.leg(0, 0, 10, 10), 14, "floor sqrt 200");
        assertEq(tour.leg(-5, -5, 5, 5), 14, "negative coords");
    }

    function test_breakCheckerFindsTheLeakWithoutChangingState() public {
        BreakChecker checker = new BreakChecker();
        LeakyToken token = new LeakyToken();
        bytes memory spec = abi.encode(address(token), abi.encodeCall(LeakyToken.supplyMatches, ()));

        bytes[] memory honest = new bytes[](2);
        honest[0] = abi.encodeCall(LeakyToken.faucet, ());
        honest[1] = abi.encodeCall(LeakyToken.transfer, (address(0xBEEF), 50));
        (bool ok,) = checker.verify(0, spec, address(0), abi.encode(honest));
        assertTrue(!ok, "honest transfer keeps invariant");

        bytes[] memory exploit = new bytes[](2);
        exploit[0] = abi.encodeCall(LeakyToken.faucet, ());
        exploit[1] = abi.encodeCall(LeakyToken.transfer, (address(checker), 100));
        uint256 score;
        (ok, score) = checker.verify(0, spec, address(0), abi.encode(exploit));
        assertTrue(ok, "self transfer breaks invariant");
        assertEq(score, 2, "two calls");
        assertEq(token.totalSupply(), 0, "target state untouched");

        bytes[] memory failing = new bytes[](1);
        failing[0] = abi.encodeCall(LeakyToken.transfer, (address(checker), 1));
        (ok,) = checker.verify(0, spec, address(0), abi.encode(failing));
        assertTrue(!ok, "reverting step does not count");
    }

    function test_probeIsNotCallableFromOutside() public {
        BreakChecker checker = new BreakChecker();
        vm.expectRevert(BreakChecker.OnlySelf.selector);
        checker.probe(address(this), "", new bytes[](0));
    }

    function test_hooksAgree() public {
        BaselineFeeHook baseline = new BaselineFeeHook(3000, 100);
        PackedFeeHook packed = new PackedFeeHook(3000, 100);
        PoolKey memory key = PoolKey(address(1), address(2), 500, 60, address(0));
        SwapParams memory params = SwapParams(true, -1, 0);
        (bytes4 s1,, uint24 f1) = baseline.beforeSwap(address(this), key, params, "");
        (bytes4 s2,, uint24 f2) = packed.beforeSwap(address(this), key, params, "");
        assertTrue(s1 == s2, "selector");
        assertEq(f1, f2, "fee");
    }
}
