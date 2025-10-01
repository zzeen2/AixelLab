// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import "@openzeppelin/contracts/token/ERC721/IERC721Receiver.sol";
import "./EntryPoint.sol"; // UserOperation 정의가 있으나 충돌 회피를 위해 별도 구조체 사용

contract SmartAccount is IERC721Receiver {
    address public owner;  
    address public entryPoint;
    uint256 internal _nonce;
    
    // ERC-721 호환성을 위한 승인 매핑
    mapping(address => mapping(address => bool)) private _operatorApprovals;
    
    event Executed(address indexed target, uint value, bytes data);
    event ExecutionFailed(address indexed target, uint value, bytes data, string reason);

    // 스마트 계정 생성자
    constructor(address _owner, address _entryPoint) {
        owner = _owner;
        entryPoint = _entryPoint;
    }

    // entrypoint만 호출 가능하도록 제한
    modifier onlyEntryPoint() {
        require(msg.sender == entryPoint, "Only entrypoint");
        _;
    }

    // 소유자만 호출 가능
    modifier onlyOwner() {
        require(msg.sender == owner, "Only owner");
        _;
    }

    // 실행은 EntryPoint를 통해서만
    function execute(address to, uint value, bytes calldata data) external onlyEntryPoint {
        (bool success, bytes memory returnData) = to.call{value: value}(data);
        if (!success) {
            // Return the revert reason if available
            if (returnData.length > 0) {
                assembly {
                    let returnDataSize := mload(returnData)
                    revert(add(32, returnData), returnDataSize)
                }
            } else {
                revert("Execution failed");
            }
        }
        emit Executed(to, value, data);
    }

    // 배치 실행 (EntryPoint 경유)
    function executeBatch(address[] calldata targets, uint[] calldata values, bytes[] calldata datas) external onlyEntryPoint {
        require(targets.length == values.length && values.length == datas.length, "Array length mismatch");
        
        for (uint i = 0; i < targets.length; i++) {
            (bool success, bytes memory returnData) = targets[i].call{value: values[i]}(datas[i]);
            if (!success) {
                string memory reason = "Unknown error";
                if (returnData.length > 0) {
                    assembly {
                        let returnDataSize := mload(returnData)
                        reason := add(32, returnData)
                    }
                }
                emit ExecutionFailed(targets[i], values[i], datas[i], reason);
                revert(string(abi.encodePacked("Batch execution failed at index ", i, ": ", reason)));
            }
            emit Executed(targets[i], values[i], datas[i]);
        }
    }

    // 서명 검증 // useroperation의 서명이 유효한지 확인할 때
    function isValidSignature(bytes32 _hash, bytes calldata sig) external view returns (bool) {
        // EntryPoint에서 이미 ethSignedMessageHash로 전달되므로 그대로 사용
        address recovered = _recoverSigner(_hash, sig);
        return recovered == owner;
    }

    // 서명 복원 - ethSignedMessageHash를 직접 사용
    function _recoverSigner(bytes32 _ethSignedHash, bytes memory sig) internal pure returns (address) {
        (bytes32 r, bytes32 s, uint8 v) = _splitSignature(sig);
        return ecrecover(_ethSignedHash, v, r, s);
    }

    function _splitSignature(bytes memory sig) internal pure returns (bytes32 r, bytes32 s, uint8 v) {
        require(sig.length == 65, "Invalid signature length");
        assembly {
            r := mload(add(sig, 32))     
            s := mload(add(sig, 64))
            v := byte(0, mload(add(sig, 96))) 
        }
    }

    // 소유자 변경
    function changeOwner(address newOwner) external onlyOwner {
        require(newOwner != address(0), "Invalid new owner");
        owner = newOwner;
    }

    function getBalance() external view returns (uint256) {
        return address(this).balance; // 스마트 계정이 가지고있는 이더 잔액 
    }

    function getNonce() external view returns (uint256) {
        return _nonce;
    }

    // ERC721 토큰 수신 가능하도록 설정
    function onERC721Received(
        address,
        address,
        uint256,
        bytes calldata
    ) external pure returns (bytes4) {
        return 0x150b7a02; // IERC721Receiver.onERC721Received.selector
    }
    
    receive() external payable {}
    
    // ERC-721 호환성을 위한 승인 함수들
    function setApprovalForAll(address operator, bool approved) external onlyOwner {
        _operatorApprovals[owner][operator] = approved;
    }
    
    function isApprovedForAll(address tokenOwner, address operator) external view returns (bool) {
        return _operatorApprovals[tokenOwner][operator];
    }
}

// SmartAccount에 validateUserOp를 추가하기 위한 확장
// 로컬 정의 구조체(ABI 호환)
struct PackedUserOperation {
    address sender;
    uint256 nonce;
    bytes initCode;
    bytes callData;
    uint256 callGasLimit;
    uint256 verificationGasLimit;
    uint256 preVerificationGas;
    uint256 maxFeePerGas;
    uint256 maxPriorityFeePerGas;
    bytes paymasterAndData;
    bytes signature;
}

contract SmartAccount4337Ext is SmartAccount {
    constructor(address _owner, address _entryPoint) SmartAccount(_owner, _entryPoint) {}

    function validateUserOp(PackedUserOperation calldata userOp, bytes32 userOpHash, uint256 missingAccountFunds) external onlyEntryPoint returns (uint256) {
        // sender 체크 (이 계정에 대한 UserOp 이어야 함)
        if (userOp.sender != address(this)) return 1;

        // 서명 검증
        bytes32 ethSigned = keccak256(abi.encodePacked("\x19Ethereum Signed Message:\n32", userOpHash));
        address recovered = _recoverSigner(ethSigned, userOp.signature);
        if (recovered != owner) {
            return 1; // invalid signature
        }

        // nonce 간단 관리 (EntryPoint에서 관리하는 경우가 많지만, 로컬 검증용 증가)
        // userOp.nonce는 외부에서 관리될 수 있으므로 내부 nonce 증가만 최소화
        _nonce = userOp.nonce + 1;

        // EntryPoint가 요청한 부족분 송금 (Paymaster 사용 시 보통 0)
        if (missingAccountFunds > 0) {
            (bool s, ) = payable(msg.sender).call{value: missingAccountFunds}("");
            s; // ignore
        }
        return 0;
    }
}