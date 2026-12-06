// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {IVerifier} from "./IVerifier.sol";

/// @notice Accepts a proof when at least `threshold` of the bounty's chosen attestors signed the same verdict.
/// @dev For checks too heavy for the EVM (decompressing files, running Lean, executing code, reading another
/// chain). Each attestor independently runs the verifier module named by `moduleHash` on the parameters named
/// by `paramsHash`, then signs. The requester fixes the attestor set and threshold inside the spec, so the
/// escrow's spec hash commits to exactly who may approve a payout.
///
/// spec  = abi.encode(address[] attestors, uint256 threshold, bytes32 moduleHash, bytes32 paramsHash)
/// proof = abi.encode(bytes32 submissionHash, uint256 score, bytes[] signatures)
/// Signatures must come from distinct attestors in ascending address order.
contract AttestorSetVerifier is IVerifier {
    bytes32 public constant VERDICT_TYPEHASH =
        keccak256("Verdict(bytes32 bountyId,bytes32 submissionHash,address solver,uint256 score)");
    bytes32 private constant DOMAIN_TYPEHASH =
        keccak256("EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)");
    uint256 private constant SECP256K1N_HALF = 0x7FFFFFFFFFFFFFFFFFFFFFFFFFFFFFFF5D576E7357A4501DDFE92F46681B20A0;
    uint256 public constant MAX_ATTESTORS = 16;

    function verify(bytes32 bountyId, bytes calldata spec, address solver, bytes calldata proof)
        external
        view
        returns (bool ok, uint256 score)
    {
        (address[] memory attestors, uint256 threshold,,) = abi.decode(spec, (address[], uint256, bytes32, bytes32));
        if (threshold == 0 || threshold > attestors.length || attestors.length > MAX_ATTESTORS) return (false, 0);
        bytes32 submissionHash;
        bytes[] memory signatures;
        (submissionHash, score, signatures) = abi.decode(proof, (bytes32, uint256, bytes[]));

        bytes32 digest = verdictDigest(bountyId, submissionHash, solver, score);
        address last;
        uint256 count;
        for (uint256 i; i < signatures.length; ++i) {
            address signer = _recover(digest, signatures[i]);
            if (signer <= last) return (false, 0);
            if (!_contains(attestors, signer)) return (false, 0);
            last = signer;
            ++count;
        }
        return (count >= threshold, score);
    }

    function verdictDigest(bytes32 bountyId, bytes32 submissionHash, address solver, uint256 score)
        public
        view
        returns (bytes32)
    {
        bytes32 structHash = keccak256(abi.encode(VERDICT_TYPEHASH, bountyId, submissionHash, solver, score));
        bytes32 domain = keccak256(
            abi.encode(DOMAIN_TYPEHASH, keccak256("DitoAttestorSet"), keccak256("1"), block.chainid, address(this))
        );
        return keccak256(abi.encodePacked("\x19\x01", domain, structHash));
    }

    function _contains(address[] memory set, address value) private pure returns (bool) {
        for (uint256 i; i < set.length; ++i) {
            if (set[i] == value) return true;
        }
        return false;
    }

    function _recover(bytes32 digest, bytes memory signature) private pure returns (address) {
        if (signature.length != 65) return address(0);
        bytes32 r;
        bytes32 s;
        uint8 v;
        assembly {
            r := mload(add(signature, 32))
            s := mload(add(signature, 64))
            v := byte(0, mload(add(signature, 96)))
        }
        if (uint256(s) > SECP256K1N_HALF) return address(0);
        if (v < 27) v += 27;
        if (v != 27 && v != 28) return address(0);
        return ecrecover(digest, v, r, s);
    }
}
