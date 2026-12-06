// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {IVerifier} from "../IVerifier.sol";

/// @notice Find a sequence of calls that makes a contract's invariant return false. Score is the number of calls.
/// @dev The calls run inside a frame that always reverts, so the target's real state never changes: the checker
/// only learns whether the invariant broke. Calls reach the target from this checker's address. An invariant
/// call that reverts does not count as broken, so a solver cannot win by starving it of gas.
/// spec  = abi.encode(address target, bytes invariantCall)  a view call that returns bool
/// proof = abi.encode(bytes[] calls)  calldata sent to the target in order
contract BreakChecker is IVerifier {
    error ProbeResult(bool broken);
    error OnlySelf();

    uint256 public constant MAX_CALLS = 16;

    function verify(bytes32, bytes calldata spec, address, bytes calldata proof)
        external
        returns (bool ok, uint256 score)
    {
        (address target, bytes memory invariantCall) = abi.decode(spec, (address, bytes));
        bytes[] memory calls = abi.decode(proof, (bytes[]));
        if (calls.length == 0 || calls.length > MAX_CALLS || target.code.length == 0) return (false, 0);
        try this.probe(target, invariantCall, calls) {
            return (false, 0);
        } catch (bytes memory reason) {
            if (reason.length != 36 || bytes4(reason) != ProbeResult.selector) return (false, 0);
            bool broken;
            assembly {
                broken := mload(add(reason, 36))
            }
            return (broken, calls.length);
        }
    }

    /// @dev Always reverts with ProbeResult. Only callable by this contract.
    function probe(address target, bytes memory invariantCall, bytes[] memory calls) external {
        if (msg.sender != address(this)) revert OnlySelf();
        for (uint256 i; i < calls.length; ++i) {
            (bool ok,) = target.call(calls[i]);
            if (!ok) revert ProbeResult(false);
        }
        (bool success, bytes memory ret) = target.staticcall(invariantCall);
        if (!success || ret.length < 32) revert ProbeResult(false);
        bool holds = abi.decode(ret, (bool));
        revert ProbeResult(!holds);
    }
}
