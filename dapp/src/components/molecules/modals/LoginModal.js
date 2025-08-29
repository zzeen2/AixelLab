import React from 'react';
import styled from 'styled-components';
import { useNavigate } from 'react-router-dom';
import { requestMetaMaskMessage, verifyMetaMaskSignature } from '../../../api/auth';

const ModalOverlay = styled.div`
    position: fixed;
    top: 0;
    left: 0;
    right: 0;
    bottom: 0;
    background: rgba(0, 0, 0, 0.8);
    backdrop-filter: blur(10px);
    display: flex;
    justify-content: center;
    align-items: center;
    z-index: 1000;
    animation: fadeIn 0.3s ease-out;
    
    @keyframes fadeIn {
        from { opacity: 0; }
        to { opacity: 1; }
    }
`;

const ModalContainer = styled.div`
    background: linear-gradient(135deg, #1a1a2e 0%, #16213e 100%);
    border-radius: 24px;
    padding: 40px;
    max-width: 480px;
    width: 90%;
    border: 1px solid rgba(255, 255, 255, 0.1);
    box-shadow: 0 25px 80px rgba(0, 0, 0, 0.5);
    animation: slideInUp 0.3s ease-out;
    
    @keyframes slideInUp {
        from { 
            transform: translateY(50px); 
            opacity: 0; 
        }
        to { 
            transform: translateY(0); 
            opacity: 1; 
        }
    }
`;

const ModalHeader = styled.div`
    text-align: center;
    margin-bottom: 32px;
`;

const ModalTitle = styled.h2`
    font-size: 2rem;
    font-weight: 700;
    color: #ffffff;
    margin: 0 0 12px 0;
    background: linear-gradient(135deg, #667eea 0%, #764ba2 100%);
    -webkit-background-clip: text;
    -webkit-text-fill-color: transparent;
    background-clip: text;
`;

const ModalSubtitle = styled.p`
    font-size: 1rem;
    color: #a8b2d1;
    margin: 0;
    line-height: 1.6;
`;

const LoginOptions = styled.div`
    display: flex;
    flex-direction: column;
    gap: 16px;
    margin-bottom: 32px;
`;

const LoginButton = styled.button`
    background: ${props => props.variant === 'google' ? '#5a7cfa' : '#e8a87c'};
    color: white;
    border: none;
    padding: 18px 24px;
    border-radius: 16px;
    font-size: 1.1rem;
    font-weight: 600;
    cursor: pointer;
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 12px;
    transition: all 0.3s ease;
    position: relative;
    overflow: hidden;
    
    &:hover {
        transform: translateY(-2px);
        box-shadow: 0 12px 30px rgba(0, 0, 0, 0.3);
        background: ${props => props.variant === 'google' ? '#4a6ce8' : '#d89a6b'};
    }
    
    &:active {
        transform: translateY(0);
    }
    
    &::before {
        content: '';
        position: absolute;
        top: 0;
        left: -100%;
        width: 100%;
        height: 100%;
        background: linear-gradient(90deg, transparent, rgba(255, 255, 255, 0.2), transparent);
        transition: left 0.5s;
    }
    
    &:hover::before {
        left: 100%;
    }
`;

const ButtonIcon = styled.div`
    width: 20px;
    height: 20px;
    display: flex;
    align-items: center;
    justify-content: center;
`;

const GoogleIcon = () => (
    <svg viewBox="0 0 24 24" width="20" height="20">
        <path fill="#4285F4" d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"/>
        <path fill="#34A853" d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"/>
        <path fill="#FBBC05" d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z"/>
        <path fill="#EA4335" d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z"/>
    </svg>
);

const MetaMaskIcon = () => (
    <img 
        src="data:image/svg+xml;base64,PHN2ZyB3aWR0aD0iMTAyNSIgaGVpZ2h0PSIxMDI1IiB2aWV3Qm94PSIwIDAgMTAyNSAxMDI1IiBmaWxsPSJub25lIiB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciPgo8ZyBjbGlwLXBhdGg9InVybCgjY2xpcDBfNTQyXzMxODYpIj4KPHBhdGggZD0iTTg2Mi4wMDUgODcxLjU0Nkw2ODkuMTE0IDgyMC4wNjVMNTU4LjczIDg5OC4wMDZMNDY3Ljc2MyA4OTcuOTY4TDMzNy4zMDMgODIwLjA2NUwxNjQuNDg4IDg3MS41NDZMMTExLjkyIDY5NC4wODdMMTY0LjQ4OCA0OTcuMTMzTDExMS45MiAzMzAuNjEzTDE2NC40ODggMTI0LjIzM0w0MzQuNTI2IDI4NS41NjdINTkxLjk2N0w4NjIuMDA1IDEyNC4yMzNMOTE0LjU3MyAzMzAuNjEzTDg2Mi4wMDUgNDk3LjEzM0w5MTQuNTczIDY5NC4wODdMODYyLjAwNSA4NzEuNTQ2WiIgZmlsbD0iI0ZGNUMxNiIvPgo8cGF0aCBkPSJNMTY0LjUyNyAxMjQuMjMzTDQzNC41NjYgMjg1LjY4TDQyMy44MjYgMzk2LjQ3OUwxNjQuNTI3IDEyNC4yMzNaIiBmaWxsPSIjRkY1QzE2Ii8+CjxwYXRoIGQ9Ik0zMzcuMzQgNjk0LjE2M0w0NTYuMTU1IDc4NC42NzJMMzM3LjM0IDgyMC4wNjVWNjk0LjE2M1oiIGZpbGw9IiNGRjVDMTYiLz4KPHBhdGggZD0iTTQ0Ni42NTkgNTQ0LjUyNUw0MjMuODIzIDM5Ni41NTRMMjc3LjY1IDQ5Ny4xNjlMMjc3LjU3NCA0OTcuMTMyVjQ5Ny4yMDdMMjc4LjAyNiA2MDAuNzc2TDMzNy4zMDIgNTQ0LjUyNUgzMzcuMzRINDQ2LjY1OVoiIGZpbGw9IiNGRjVDMTYiLz4KPHBhdGggZD0iTTg2Mi4wMDUgMTI0LjIzM0w1OTEuOTY3IDI4NS42OEw2MDIuNjY5IDM5Ni40NzlMODYyLjAwNSAxMjQuMjMzWiIgZmlsbD0iI0ZGNUMxNiIvPgo8cGF0aCBkPSJNNjg5LjE5IDY5NC4xNjNMNTcwLjM3NSA3ODQuNjcyTDY4OS4xOSA4MjAuMDY1VjY5NC4xNjNaIiBmaWxsPSIjRkY1QzE2Ii8+CjxwYXRoIGQ9Ik03NDguOTIyIDQ5Ny4yMDdINzQ4Ljk2SDc0OC45MjJWNDk3LjEzMkw3NDguODg0IDQ5Ny4xNjlMNjAyLjcxMSAzOTYuNTU0TDU3OS44NzUgNTQ0LjUyNUg2ODkuMTk0TDc0OC41MDggNjAwLjc3Nkw3NDguOTIyIDQ5Ny4yMDdaIiBmaWxsPSIjRkY1QzE2Ii8+CjxwYXRoIGQ9Ik0zMzcuMzAzIDgyMC4wNjJMMTY0LjQ4OCA4NzEuNTQ0TDExMS45MiA2OTQuMTZIMzM3LjMwM1Y4MjAuMDYyWiIgZmlsbD0iI0UzNDgwNyIvPgo8cGF0aCBkPSJNNDQ2LjYyMyA1NDQuNDg3TDQ3OS42MzQgNzU4LjRMNDMzLjg4NiA2MzkuNDYzTDI3Ny45NTMgNjAwLjc3NkwzMzcuMjY3IDU0NC40ODdINDQ2LjU4Nkg0NDYuNjIzWiIgZmlsbD0iI0UzNDgwNyIvPgo8cGF0aCBkPSJNNjg5LjE4OCA4MjAuMDYyTDg2Mi4wMDMgODcxLjU0NEw5MTQuNTcxIDY5NC4xNkg2ODkuMTg4VjgyMC4wNjJaIiBmaWxsPSIjRTM0ODA3Ii8+CjxwYXRoIGQ9Ik01NzkuODcgNTQ0LjQ4N0w1NDYuODU5IDc1OC40TDU5Mi42MDcgNjM5LjQ2M0w3NDguNTQgNjAwLjc3Nkw2ODkuMTg5IDU0NC40ODdINTc5Ljg3WiIgZmlsbD0iI0UzNDgwNyIvPgo8cGF0aCBkPSJNMTExLjkyIDY5NC4wODVMMTY0LjQ4OCA0OTcuMTMxSDI3Ny41MzhMMjc3Ljk1MiA2MDAuNzM3TDQzMy44ODYgNjM5LjQyNEw0NzkuNjMzIDc1OC4zNjFMNDU2LjExOSA3ODQuNTU2TDMzNy4zMDQgNjk0LjA0N0gxMTEuOTJWNjk0LjA4NVoiIGZpbGw9IiNGRjhENUQiLz4KPHBhdGggZD0iTTkxNC41NzMgNjk0LjA4NUw4NjIuMDA0IDQ5Ny4xMzFINzQ4Ljk1NUw3NDguNTQgNjAwLjczN0w1OTIuNjA3IDYzOS40MjRMNTQ2Ljg1OSA3NTguMzYxTDU3MC4zNzQgNzg0LjU1Nkw2ODkuMTg5IDY5NC4wNDdIOTE0LjU3M1Y2OTQuMDg1WiIgZmlsbD0iI0ZGOEQ1RCIvPgo8cGF0aCBkPSJNNTkxLjk2OSAyODUuNTY3SDUxMy4yNDlINDM0LjUyOEw0MjMuODI2IDM5Ni4zNjZMNDc5LjYzNSA3NTguMjVINTQ2Ljg2Mkw2MDIuNzA5IDM5Ni4zNjZMNTkxLjk2OSAyODUuNTY3WiIgZmlsbD0iI0ZGOEQ1RCIvPgo8cGF0aCBkPSJNMTY0LjQ4OCAxMjQuMjMzTDExMS45MiAzMzAuNjEzTDE2NC40ODggNDk3LjEzM0gyNzcuNTM4TDQyMy43ODcgMzk2LjQ3OUwxNjQuNDg4IDEyNC4yMzNaIiBmaWxsPSIjNjYxODAwIi8+CjxwYXRoIGQ9Ik00MTMuOTUxIDU4Ny40NTFIMzYyLjczOUwzMzQuODU0IDYxNC43ODFMNDMzLjkyMyA2MzkuMzQ5TDQxMy45NTEgNTg3LjQxM1Y1ODcuNDUxWiIgZmlsbD0iIzY2MTgwMCIvPgo8cGF0aCBkPSJNODYyLjAwNiAxMjQuMjMzTDkxNC41NzQgMzMwLjYxM0w4NjIuMDA2IDQ5Ny4xMzNINzQ4Ljk1Nkw2MDIuNzA3IDM5Ni40NzlMODYyLjAwNiAxMjQuMjMzWiIgZmlsbD0iIzY2MTgwMCIvPgo8cGF0aCBkPSJNNjEyLjYxNyA1ODcuNDUxSDY2My45MDRMNjkxLjc5IDYxNC44MTlMNTkyLjYwNyA2MzkuNDI0TDYxMi42MTcgNTg3LjQxM1Y1ODcuNDUxWiIgZmlsbD0iIzY2MTgwMCIvPgo8cGF0aCBkPSJNNTU4LjY5MiA4MjcuNDFMNTcwLjM3MyA3ODQuNjM1TDU0Ni44NTkgNzU4LjQ0SDQ3OS41OTRMNDU2LjA4IDc4NC42MzVMNDY3Ljc2MiA4MjcuNDEiIGZpbGw9IiM2NjE4MDAiLz4KPHBhdGggZD0iTTU1OC42ODkgODI3LjQwN1Y4OTguMDQzSDQ2Ny43NlY4MjcuNDA3SDU1OC42ODlaIiBmaWxsPSIjQzBDNENEIi8+CjxwYXRoIGQ9Ik0zMzcuMzQgODE5Ljk5TDQ2Ny44MzcgODk4LjAwN1Y4MjcuMzcyTDQ1Ni4xNTUgNzg0LjU5N0wzMzcuMzQgODE5Ljk5WiIgZmlsbD0iI0U3RUJGNiIvPgo8cGF0aCBkPSJNNjg5LjE5IDgxOS45OUw1NTguNjkzIDg5OC4wMDdWODI3LjM3Mkw1NzAuMzc1IDc4NC41OTdMNjg5LjE5IDgxOS45OVoiIGZpbGw9IiNFN0VCRjYiLz4KPC9nPgo8ZGVmcz4KPGNsaXBQYXRoIGlkPSJjbGlwMF81NDJfMzE4NiI+CjxyZWN0IHdpZHRoPSIxMDI0IiBoZWlnaHQ9IjEwMjQiIGZpbGw9IndoaXRlIiB0cmFuc2Zvcm09InRyYW5zbGF0ZSgwLjk4NjMyOCAwLjUpIi8+CjwvY2xpcFBhdGg+CjwvZGVmcz4KPC9zdmc+Cg==" 
        alt="MetaMask" 
        width="20" 
        height="20"
    />
);

const ButtonText = styled.span`
    font-size: 1.1rem;
    font-weight: 600;
`;

const CloseButton = styled.button`
    background: transparent;
    color: #a8b2d1;
    border: 1px solid rgba(255, 255, 255, 0.2);
    padding: 12px 24px;
    border-radius: 12px;
    font-size: 1rem;
    font-weight: 500;
    cursor: pointer;
    transition: all 0.3s ease;
    width: 100%;
    
    &:hover {
        background: rgba(255, 255, 255, 0.1);
        border-color: rgba(255, 255, 255, 0.3);
        color: #ffffff;
    }
`;

const Divider = styled.div`
    display: flex;
    align-items: center;
    margin: 24px 0;
    color: #a8b2d1;
    font-size: 0.9rem;
    
    &::before,
    &::after {
        content: '';
        flex: 1;
        height: 1px;
        background: rgba(255, 255, 255, 0.2);
    }
    
    span {
        margin: 0 16px;
    }
`;

const LoginModal = ({ isOpen, onClose }) => {
    const navigate = useNavigate();
    
    const handleGoogleLogin = async () => {
        try {
            window.location.href = "http://localhost:4000/auth/google";
        } catch (error) {
            console.log("Google login failed", error);
        }
    };

    const handleMetamaskLogin = async () => {
        try {
            // 메타마스크가 설치되어 있는지 확인
            if (typeof window.ethereum === 'undefined') {
                alert('MetaMask is not installed. Please install MetaMask to continue.');
                return;
            }

            // 메타마스크 연결 요청
            const accounts = await window.ethereum.request({ 
                method: 'eth_requestAccounts' 
            });

            if (accounts.length === 0) {
                alert('Please select an account in MetaMask.');
                return;
            }

            const walletAddress = accounts[0];
            console.log('Connected MetaMask account:', walletAddress);

            // 서버에서 서명할 메시지 요청
            const messageResponse = await requestMetaMaskMessage(walletAddress);
            
            if (!messageResponse.success) {
                alert('Signature message generation failed.');
                return;
            }

            const message = messageResponse.message;

            // 사용자에게 서명 요청
            const signature = await window.ethereum.request({
                method: 'personal_sign',
                params: [message, walletAddress]
            });

            console.log('Signature completed:', signature);

            // 서명 검증 및 로그인
            const verifyResponse = await verifyMetaMaskSignature(
                walletAddress, 
                signature
            );

            if (verifyResponse.success) {
                const userData = verifyResponse.user;
                
                localStorage.setItem('userInfo', JSON.stringify(userData));
                
                // 모달 닫기
                onClose();
                
                // 마이페이지로 이동
                navigate('/profile');
            } else {
                alert('Login failed. Please try again in a moment');
            }
        } catch (error) {
            console.log("Metamask login failed", error);
            
            if (error.code === 4001) {
                alert('User rejected the connection request.');
            } else if (error.code === -32002) {
                alert('Please check your MetaMask extension and try again.');
            } else {
                alert('Failed to connect to MetaMask. Please try again.');
            }
        }
    };

    if (!isOpen) return null;

    return (
        <ModalOverlay onClick={onClose}>
            <ModalContainer onClick={(e) => e.stopPropagation()}>
                <ModalHeader>
                    <ModalTitle>🚀 Welcome to AixelLab</ModalTitle>
                    <ModalSubtitle>
                        Choose your preferred login method to create your own pixel art and mint unique NFTs
                    </ModalSubtitle>
                </ModalHeader>

                <LoginOptions>
                    <LoginButton variant="google" onClick={handleGoogleLogin}>
                        <ButtonIcon>
                            <GoogleIcon />
                        </ButtonIcon>
                        <ButtonText>Continue with Google</ButtonText>
                    </LoginButton>
                    
                    <LoginButton variant="metamask" onClick={handleMetamaskLogin}>
                        <ButtonIcon>
                            <MetaMaskIcon />
                        </ButtonIcon>
                        <ButtonText>Connect with MetaMask</ButtonText>
                    </LoginButton>
                </LoginOptions>

                <Divider>
                    <span>or</span>
                </Divider>

                <CloseButton onClick={onClose}>
                    Maybe Later
                </CloseButton>
            </ModalContainer>
        </ModalOverlay>
    );
};

export default LoginModal; 