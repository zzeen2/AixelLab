import React, { useState, useEffect } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import styled from 'styled-components';
import { ethers } from 'ethers';
import { getArtworkDetail, getNFTDetail } from '../../api/user';
import { listNFT, getListing, cancelListing, getListingHistory, buyNFT, getSmartAccountPredict } from '../../api/marketplace';
import { getCurrentUser } from '../../api/auth';
import { executeMinting, getUserOpHash, createUserOperation, getVoteThreshold } from '../../api/voting';
import NFTDetailTemplate from '../templates/NFTDetailTemplate';
import CreatorInfo from '../molecules/ui/CreatorInfo';
import DetailItem from '../molecules/ui/DetailItem';
import DetailCard from '../molecules/ui/DetailCard';

// Contract address (TODO: replace with env/prop)
const CONTRACT_ADDRESS = '0x8F5C6638F909794c50800DC8Da484E531c8F7571';

// ===== 모달 스타일 컴포넌트들 =====
const ModalOverlay = styled.div`
  position: fixed;
  top: 0;
  left: 0;
  right: 0;
  bottom: 0;
  background: rgba(0, 0, 0, 0.8);
  display: flex;
  align-items: center;
  justify-content: center;
  z-index: 1000;
  backdrop-filter: blur(10px);
`;

const ModalContainer = styled.div`
  background: #0d1017;
  border-radius: 16px;
  border: 1px solid rgba(255, 255, 255, 0.1);
  max-width: 1200px;
  width: 90%;
  max-height: 90vh;
  overflow-y: auto;
  position: relative;
  box-shadow: 0 20px 60px rgba(0, 0, 0, 0.5);
  
  /* 스크롤바 숨기기 */
  scrollbar-width: none; /* Firefox */
  -ms-overflow-style: none; /* IE and Edge */
  
  &::-webkit-scrollbar {
    display: none; /* Chrome, Safari, Opera */
  }
`;

const ModalHeader = styled.div`
  display: flex;
  justify-content: space-between;
  align-items: center;
  padding: 16px 32px;
  border-bottom: 1px solid rgba(255, 255, 255, 0.1);
`;

const CloseButton = styled.button`
  background: none;
  border: 1px solid rgba(255, 255, 255, 0.2);
  color: rgba(255, 255, 255, 0.6);
  font-size: 18px;
  cursor: pointer;
  padding: 8px;
  width: 32px;
  height: 32px;
  border-radius: 50%;
  display: flex;
  align-items: center;
  justify-content: center;
  transition: all 0.2s ease;
  
  &:hover {
    background: rgba(255, 255, 255, 0.1);
    color: rgba(255, 255, 255, 0.8);
    border-color: rgba(255, 255, 255, 0.3);
  }
`;

const ModalContent = styled.div`
  padding: 32px;
`;

// ===== Voting 스타일 컴포넌트들 =====
const ContentLayout = styled.div`
  display: grid;
  grid-template-columns: 1.2fr 0.8fr;
  gap: 40px;
  margin-top: 24px;
  align-items: stretch;
`;

const ImageSection = styled.div`
  display: flex;
  flex-direction: column;
  gap: 24px;
`;

const ArtworkImage = styled.img`
  width: 100%;
  height: auto;
  object-fit: cover;
  border-radius: 16px;
  display: block;
  box-shadow: 0 8px 32px rgba(0, 0, 0, 0.3);
`;

const InfoSection = styled.div`
  display: flex;
  flex-direction: column;
  height: 100%;
`;

const InfoCard = styled.div`
  background: rgba(255, 255, 255, 0.05);
  border-radius: 16px;
  padding: 24px;
  border: 1px solid rgba(255, 255, 255, 0.1);
  backdrop-filter: blur(10px);
  height: 100%;
  display: flex;
  flex-direction: column;
  overflow-y: auto;

  /* Firefox */
  scrollbar-width: thin;
  scrollbar-color: #222631 rgba(255, 255, 255, 0.06);

  /* WebKit */
  &::-webkit-scrollbar {
    width: 10px;
  }
  &::-webkit-scrollbar-track {
    background: rgba(255, 255, 255, 0.06);
    border-radius: 8px;
  }
  &::-webkit-scrollbar-thumb {
    background: #222631; /* solid dark */
    border-radius: 8px;
    border: 2px solid rgba(13, 16, 23, 0.9); /* matches modal background */
  }
  &::-webkit-scrollbar-thumb:hover {
    background: #2a2f3a; /* slightly lighter on hover */
  }
`;

const InfoTitle = styled.h2`
  font-size: 24px;
  font-weight: 700;
  color: #ffffff;
  margin: 0 0 16px 0;
  font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', 'Roboto', sans-serif;
`;

const InfoDescription = styled.p`
  font-size: 16px;
  color: rgba(255, 255, 255, 0.7);
  margin: 0 0 24px 0;
  line-height: 1.6;
  font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', 'Roboto', sans-serif;
`;

const ArtistInfo = styled.div`
  display: flex;
  align-items: center;
  gap: 12px;
  margin-bottom: 24px;
`;

const ArtistAvatar = styled.div`
  width: 40px;
  height: 40px;
  border-radius: 50%;
  background: linear-gradient(135deg, #8b5cf6, #ec4899);
  display: flex;
  align-items: center;
  justify-content: center;
  color: #ffffff;
  font-weight: 600;
  font-size: 16px;
  font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', 'Roboto', sans-serif;
`;

const ArtistDetails = styled.div`
  display: flex;
  flex-direction: column;
`;

const ArtistName = styled.div`
  font-size: 16px;
  font-weight: 600;
  color: #ffffff;
  font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', 'Roboto', sans-serif;
`;

const ArtistAddress = styled.div`
  font-size: 12px;
  color: rgba(255, 255, 255, 0.6);
  font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', 'Roboto', sans-serif;
`;

const VoteStats = styled.div`
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 16px;
  margin-bottom: 24px;
`;

const StatCard = styled.div`
  background: rgba(255, 255, 255, 0.05);
  border-radius: 12px;
  padding: 16px;
  text-align: center;
  border: 1px solid rgba(255, 255, 255, 0.1);
`;

const StatNumber = styled.div`
  font-size: 24px;
  font-weight: 700;
  color: #ffffff;
  margin-bottom: 4px;
  font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', 'Roboto', sans-serif;
`;

const StatLabel = styled.div`
  font-size: 12px;
  color: rgba(255, 255, 255, 0.6);
  font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', 'Roboto', sans-serif;
`;

const ProgressSection = styled.div`
  margin-bottom: 24px;
`;

const ProgressBar = styled.div`
  width: 100%;
  height: 8px;
  background: rgba(255, 255, 255, 0.1);
  border-radius: 4px;
  overflow: hidden;
  margin-bottom: 8px;
`;

const ProgressFill = styled.div`
  height: 100%;
  background: linear-gradient(90deg, #8b5cf6, #ec4899);
  width: ${props => props.percentage}%;
  transition: width 0.3s ease;
`;

const ProgressText = styled.div`
  display: flex;
  justify-content: space-between;
  font-size: 12px;
  color: rgba(255, 255, 255, 0.6);
  font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', 'Roboto', sans-serif;
`;

const VoteButtons = styled.div`
  display: flex;
  gap: 12px;
  margin-top: auto;
`;

const VoteButton = styled.button`
  flex: 1;
  background: ${props => props.voted ? 'linear-gradient(135deg, #8b5cf6, #ec4899)' : 'rgba(255, 255, 255, 0.1)'};
  color: #ffffff;
  border: 1px solid ${props => props.voted ? 'transparent' : 'rgba(255, 255, 255, 0.2)'};
  border-radius: 12px;
  padding: 12px 16px;
  font-size: 14px;
  font-weight: 600;
  cursor: ${props => props.disabled ? 'not-allowed' : 'pointer'};
  transition: all 0.2s ease;
  font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', 'Roboto', sans-serif;
  
  &:hover {
    background: ${props => props.voted ? 'linear-gradient(135deg, #8b5cf6, #ec4899)' : 'rgba(255, 255, 255, 0.15)'};
    transform: ${props => props.disabled ? 'none' : 'translateY(-1px)'};
  }
  
  &:disabled {
    opacity: 0.5;
  }
`;

const VotedMessage = styled.div`
  background: rgba(139, 92, 246, 0.1);
  border: 1px solid rgba(139, 92, 246, 0.3);
  border-radius: 12px;
  padding: 16px;
  text-align: center;
  color: #8b5cf6;
  font-size: 14px;
  font-weight: 600;
  font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', 'Roboto', sans-serif;
`;

// ===== 유틸리티 함수들 =====
const formatAddress = (address) => {
    if (!address) return '';
    return `${address.slice(0, 6)}...${address.slice(-4)}`;
};

const formatDate = (dateString) => {
    if (!dateString) return '';
    return new Date(dateString).toLocaleDateString('ko-KR', {
        year: 'numeric', 
        month: 'long', 
        day: 'numeric', 
        hour: '2-digit', 
        minute: '2-digit'
    });
};

// ===== OpenSea 스타일 컴포넌트들 =====
const MintedTitle = styled.h1`
    font-size: 32px;
    font-weight: 700;
    color: #fff;
    margin: 0 0 8px 0;
    width: 100%;
    text-align: left;
`;

const MintedSubInfo = styled.div`
    font-size: 16px;
    color: #8a939b;
    margin-bottom: 8px;
    display: flex;
    align-items: center;
    gap: 8px;
    width: 100%;
    justify-content: flex-start;
`;

const MintedDivider = styled.div`
    height: 1.5px;
    background: #353840;
    margin: 32px 0 24px 0;
    width: 100%;
    box-sizing: border-box;
`;

const MintedPriceRow = styled.div`
    display: flex;
    align-items: center;
    gap: 16px;
    margin-bottom: 8px;
    width: 100%;
    justify-content: flex-start;
`;

const MintedPriceLabel = styled.div`
    font-size: 14px;
    color: #8a939b;
    font-weight: 600;
    margin-right: 8px;
`;

const MintedPriceValue = styled.div`
    font-size: 32px;
    font-weight: 700;
    color: #fff;
    letter-spacing: -1px;
    &::before {
        content: 'Ξ ';
        font-size: 24px;
        color: #2081e2;
        margin-right: 2px;
    }
`;

const MintedButtonRow = styled.div`
    display: flex;
    gap: 16px;
    margin-bottom: 8px;
    width: 100%;
`;

const MintedBuyButton = styled.button`
    flex: 1;
    background: #2081e2;
    color: #fff;
    border: none;
    border-radius: 10px;
    font-size: 18px;
    font-weight: 600;
    padding: 20px 0;
    cursor: pointer;
    transition: background 0.2s;
    &:hover { background: #1868b7; }
`;

const MintedOfferButton = styled.button`
    flex: 1;
    background: transparent;
    color: #2081e2;
    border: 2px solid #2081e2;
    border-radius: 10px;
    font-size: 18px;
    font-weight: 600;
    padding: 20px 0;
    cursor: pointer;
    transition: background 0.2s, color 0.2s;
    &:hover { background: #2081e2; color: #fff; }
`;

// 판매 등록 섹션 컴포넌트 제거
const Hint = styled.div`
  margin-top: 8px; font-size: 12px; color: rgba(255,255,255,.6);
`;
// 탭 제거
const Section = styled.div``;
// 판매 액션 바 및 버튼
const ActionBar = styled.div`
  margin-top: auto;
  display: flex;
  justify-content: flex-end;
  gap: 8px;
  padding-top: 16px;
`;
const PrimaryButton = styled.button`
  padding: 10px 14px; border-radius: 10px;
  background: #8b5cf6;
  color: #fff; border: none; font-weight: 700; cursor: pointer;
  transition: opacity .2s ease;
  &:disabled { opacity: .6; cursor: not-allowed; }
`;
// (사용 안 함) MintedTabRow/MintedTab/MintedTabPanel 제거

// ===== 상태별 상세 컴포넌트들 =====
const MintedArtworkDetail = ({ artwork, listingInfo, marketHistory, historyLoading, voteThreshold }) => {
    const [detailsOpen, setDetailsOpen] = useState(true);
    const [historyOpen, setHistoryOpen] = useState(true);

    const formatAxcInline = (units) => {
        if (units === null || units === undefined) return null;
        const n = Number(units);
        if (!Number.isFinite(n)) return null;
        return (n / 1e6).toLocaleString(undefined, { minimumFractionDigits: 0, maximumFractionDigits: 6 });
    };
    return (
        <>
            <InfoTitle>{artwork.title}</InfoTitle>
            <InfoDescription>{artwork.description}</InfoDescription>

            <ArtistInfo>
                <ArtistAvatar>
                    {(artwork.user?.display_name || artwork.User?.display_name) ? (artwork.user?.display_name || artwork.User?.display_name).charAt(0).toUpperCase() : '?'}
                </ArtistAvatar>
                <ArtistDetails>
                    <ArtistName>{artwork.user?.display_name || artwork.User?.display_name || 'Unknown Artist'}</ArtistName>
                    <ArtistAddress>{formatAddress(artwork.artist_address || artwork.proposal?.artist_wallet_address || artwork.user?.wallet_address || artwork.User?.wallet_address)}</ArtistAddress>
                </ArtistDetails>
                {listingInfo && listingInfo.active && (
                    <div style={{ marginLeft: 'auto', textAlign: 'right' }}>
                        <div style={{ fontSize: '12px', color: 'rgba(255,255,255,0.6)' }}>가격</div>
                        <div style={{ fontSize: '18px', fontWeight: 700, color: '#8b5cf6' }}>
                            {formatAxcInline(listingInfo.price)} AXC
                        </div>
                    </div>
                )}
            </ArtistInfo>

            {/* Market Activity */}
            <div style={{ marginTop: '24px', padding: '16px', background: 'rgba(255, 255, 255, 0.05)', borderRadius: '12px', border: '1px solid rgba(255, 255, 255, 0.1)' }}>
                <div onClick={() => setHistoryOpen(!historyOpen)} style={{ fontSize: '14px', fontWeight: '600', color: '#fff', marginBottom: historyOpen ? '12px' : 0, display: 'flex', justifyContent: 'space-between', cursor: 'pointer' }}>
                    <span>Market Activity</span>
                    <span style={{ color: '#8b5cf6' }}>{historyOpen ? '▾' : '▸'}</span>
                </div>
                {historyOpen && (
                    <div style={{ fontSize: '12px', color: 'rgba(255, 255, 255, 0.7)' }}>
                        {historyLoading ? (
                            <div style={{ padding: '8px 0' }}>Loading...</div>
                        ) : Array.isArray(marketHistory) && marketHistory.length > 0 ? (
                            <div style={{ display: 'grid', gridTemplateColumns: '1fr 2fr 2fr', gap: '8px' }}>
                                <div style={{ fontWeight: 600, color: '#fff' }}>Price</div>
                                <div style={{ fontWeight: 600, color: '#fff' }}>From</div>
                                <div style={{ fontWeight: 600, color: '#fff' }}>Tx</div>
                                {marketHistory.map((ev, idx) => (
                                    <React.Fragment key={`${ev.txHash || 'v'}-${idx}`}>
                                        <div style={{ color: '#8b5cf6' }}>{ev.type !== 'CANCELED' && ev.priceUnits ? `${formatAxcInline(ev.priceUnits)} AXC` : '-'}</div>
                                        <div>
                                            {ev.type === 'BOUGHT' ? (
                                                <span>{formatAddress(ev.seller)} → {formatAddress(ev.buyer)}</span>
                                            ) : ev.seller ? (
                                                <span>{formatAddress(ev.seller)}</span>
                                            ) : (
                                                <span>-</span>
                                            )}
                                        </div>
                                        <div>
                                            {ev.txHash ? (
                                                <a href={`https://sepolia.etherscan.io/tx/${ev.txHash}`} target="_blank" rel="noopener noreferrer" style={{ color: '#8b5cf6', textDecoration: 'none' }}>
                                                    {formatAddress(ev.txHash)} <span style={{ fontSize: '12px' }}>↗</span>
                                                </a>
                                            ) : (
                                                <span>-</span>
                                            )}
                                        </div>
                                    </React.Fragment>
                                ))}
                            </div>
                        ) : (
                            <div style={{ padding: '8px 0' }}>No activity yet</div>
                        )}
                    </div>
                )}
            </div>

            <div style={{ marginTop: '24px', padding: '16px', background: 'rgba(255, 255, 255, 0.05)', borderRadius: '12px', border: '1px solid rgba(255, 255, 255, 0.1)' }}>
                <div onClick={() => setDetailsOpen(!detailsOpen)} style={{ fontSize: '14px', fontWeight: '600', color: '#fff', marginBottom: detailsOpen ? '12px' : 0, display: 'flex', justifyContent: 'space-between', cursor: 'pointer' }}>
                    <span>NFT Details</span>
                    <span style={{ color: '#8b5cf6' }}>{detailsOpen ? '▾' : '▸'}</span>
                </div>
                {detailsOpen && (
                    <div style={{ fontSize: '12px', color: 'rgba(255, 255, 255, 0.7)', lineHeight: '1.6' }}>
                        <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '8px' }}>
                            <span>Token ID:</span>
                            <span>{artwork.token_id !== null && artwork.token_id !== undefined ? artwork.token_id : 'N/A'}</span>
                        </div>
                        <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '8px' }}>
                            <span>Token Standard:</span>
                            <span>ERC-721</span>
                        </div>
                        <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '8px' }}>
                            <span>Network:</span>
                            <span>Sepolia Testnet</span>
                        </div>
                        <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '8px', alignItems: 'center' }}>
                            <span>Contract:</span>
                            <a 
                                href={`https://sepolia.etherscan.io/address/${CONTRACT_ADDRESS}`}
                                target="_blank" 
                                rel="noopener noreferrer"
                                style={{ color: '#8b5cf6', textDecoration: 'none', display: 'flex', alignItems: 'center', gap: '4px' }}
                            >
                                {formatAddress(CONTRACT_ADDRESS)}
                                <span style={{ fontSize: '12px' }}>↗</span>
                            </a>
                        </div>
                        <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '8px', alignItems: 'center' }}>
                            <span>Transaction:</span>
                            { (artwork.transaction_hash || artwork.proposal?.nft_transaction_hash) ? (
                                <a 
                                    href={`https://sepolia.etherscan.io/tx/${artwork.transaction_hash || artwork.proposal?.nft_transaction_hash}`}
                                    target="_blank" 
                                    rel="noopener noreferrer"
                                    style={{ color: '#8b5cf6', textDecoration: 'none', display: 'flex', alignItems: 'center', gap: '4px' }}
                                >
                                    {formatAddress(artwork.transaction_hash || artwork.proposal?.nft_transaction_hash)}
                                    <span style={{ fontSize: '12px' }}>↗</span>
                                </a>
                            ) : (
                                <span>-</span>
                            )}
                        </div>
                        <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '8px' }}>
                            <span>Creator:</span>
                            <span>{artwork.user?.display_name || artwork.User?.display_name || 'Unknown'}</span>
                        </div>
                        <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '8px' }}>
                            <span>Artist Address:</span>
                            <span>{formatAddress(artwork.artist_address || artwork.proposal?.artist_wallet_address || artwork.creator_address || artwork.owner_address)}</span>
                        </div>
                    </div>
                )}
            </div>

            <div style={{ marginTop: '16px', padding: '16px', background: 'rgba(139, 92, 246, 0.1)', borderRadius: '12px', border: '1px solid rgba(139, 92, 246, 0.3)' }}>
                <div onClick={() => setHistoryOpen(!historyOpen)} style={{ fontSize: '14px', fontWeight: '600', color: '#8b5cf6', marginBottom: historyOpen ? '12px' : 0, display: 'flex', justifyContent: 'space-between', cursor: 'pointer' }}>
                    <span>Voting History</span>
                    <span>{historyOpen ? '▾' : '▸'}</span>
                </div>
                {historyOpen && (
                    <div style={{ fontSize: '12px', color: 'rgba(139, 92, 246, 0.9)', lineHeight: '1.6' }}>
                        <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '8px' }}>
                            <span>Votes For:</span>
                            <span>{artwork.proposal?.votes_for || 0}</span>
                        </div>
                        <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '8px' }}>
                            <span>Votes Against:</span>
                            <span>{artwork.proposal?.votes_against || 0}</span>
                        </div>
                        <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '8px' }}>
                            <span>Total Votes:</span>
                            <span>{(artwork.proposal?.votes_for || 0) + (artwork.proposal?.votes_against || 0)}</span>
                        </div>
                        <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '8px' }}>
                            <span>Threshold:</span>
                            <span>{artwork.proposal?.threshold || voteThreshold}</span>
                        </div>
                    </div>
                )}
            </div>
        </>
    );
};

const VotingArtworkDetail = ({ artwork, voteThreshold }) => {
    const votesFor = artwork.proposal?.votes_for || 0;
    const votesAgainst = artwork.proposal?.votes_against || 0;
    const threshold = artwork.proposal?.threshold || voteThreshold;
    const percentage = Math.min((votesFor / threshold) * 100, 100);

    return (
        <>
            <InfoTitle>{artwork.title}</InfoTitle>
            <InfoDescription>{artwork.description}</InfoDescription>

            <ArtistInfo>
                <ArtistAvatar>
                    {(artwork.user?.display_name || artwork.User?.display_name) ? (artwork.user?.display_name || artwork.User?.display_name).charAt(0).toUpperCase() : '?'}
                </ArtistAvatar>
                <ArtistDetails>
                    <ArtistName>{artwork.user?.display_name || artwork.User?.display_name || 'Unknown Artist'}</ArtistName>
                    <ArtistAddress>{formatAddress(artwork.user?.wallet_address || artwork.User?.wallet_address)}</ArtistAddress>
                </ArtistDetails>
            </ArtistInfo>

            <div style={{ marginTop: '24px', padding: '16px', background: 'rgba(139, 92, 246, 0.1)', borderRadius: '12px', border: '1px solid rgba(139, 92, 246, 0.3)' }}>
                <div style={{ fontSize: '14px', fontWeight: '600', color: '#8b5cf6', marginBottom: '12px' }}>Voting Progress</div>
                <div style={{ fontSize: '24px', fontWeight: '700', color: '#8b5cf6', marginBottom: '12px' }}>{votesFor}/{threshold}</div>
                <div style={{ marginBottom: '16px', display: 'flex', alignItems: 'center', gap: '12px' }}>
                    <div style={{ flex: 1, height: '8px', background: 'rgba(255, 255, 255, 0.1)', borderRadius: '4px', overflow: 'hidden' }}>
                        <div style={{ height: '100%', background: 'linear-gradient(90deg, #8b5cf6, #ec4899)', width: `${percentage}%` }}></div>
                    </div>
                    <span style={{ fontSize: '12px', color: 'rgba(255, 255, 255, 0.7)', fontWeight: '600' }}>{percentage.toFixed(1)}%</span>
                </div>
                <div style={{ fontSize: '12px', color: 'rgba(255, 255, 255, 0.7)', lineHeight: '1.6' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '8px' }}>
                        <span>Votes For:</span>
                        <span>{votesFor}</span>
                    </div>
                    <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '8px' }}>
                        <span>Votes Against:</span>
                        <span>{votesAgainst}</span>
                    </div>
                    <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '8px' }}>
                        <span>Total Votes:</span>
                        <span>{votesFor + votesAgainst}</span>
                    </div>
                    <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '8px' }}>
                        <span>Threshold:</span>
                        <span>{threshold}</span>
                    </div>
                </div>
            </div>

            <div style={{ marginTop: '16px', padding: '16px', background: 'rgba(255, 255, 255, 0.05)', borderRadius: '12px', border: '1px solid rgba(255, 255, 255, 0.1)' }}>
                <div style={{ fontSize: '14px', fontWeight: '600', color: '#fff', marginBottom: '12px' }}>Voting Details</div>
                <div style={{ fontSize: '12px', color: 'rgba(255, 255, 255, 0.7)', lineHeight: '1.6' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '8px' }}>
                        <span>Proposal ID:</span>
                        <span>{artwork.proposal?.id || 'N/A'}</span>
                    </div>
                    <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '8px' }}>
                        <span>Status:</span>
                        <span>{artwork.status}</span>
                    </div>
                    <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '8px' }}>
                        <span>Created:</span>
                        <span>{formatDate(artwork.created_at)}</span>
                    </div>
                </div>
            </div>
        </>
    );
};

const FailedArtworkDetail = ({ artwork }) => {
    return (
        <>
            <InfoTitle>{artwork.title}</InfoTitle>
            <InfoDescription>{artwork.description}</InfoDescription>

            <ArtistInfo>
                <ArtistAvatar>
                    {(artwork.user?.display_name || artwork.User?.display_name) ? (artwork.user?.display_name || artwork.User?.display_name).charAt(0).toUpperCase() : '?'}
                </ArtistAvatar>
                <ArtistDetails>
                    <ArtistName>{artwork.user?.display_name || artwork.User?.display_name || 'Unknown Artist'}</ArtistName>
                    <ArtistAddress>{formatAddress(artwork.user?.wallet_address || artwork.User?.wallet_address)}</ArtistAddress>
                </ArtistDetails>
            </ArtistInfo>

            <div style={{ marginTop: '24px', padding: '16px', background: 'rgba(255, 255, 255, 0.05)', borderRadius: '12px', border: '1px solid rgba(255, 255, 255, 0.1)' }}>
                <div style={{ fontSize: '14px', fontWeight: '600', color: '#fff', marginBottom: '8px' }}>Status</div>
                <div style={{ fontSize: '24px', fontWeight: '700', color: '#dc3545' }}>Failed</div>
                <div style={{ fontSize: '12px', color: 'rgba(255, 255, 255, 0.7)', marginTop: '8px' }}>
                    This proposal did not receive enough votes to be minted as an NFT.
                </div>
            </div>

            <div style={{ marginTop: '24px', padding: '16px', background: 'rgba(220, 53, 69, 0.1)', borderRadius: '12px', border: '1px solid rgba(220, 53, 69, 0.3)' }}>
                <div style={{ fontSize: '14px', fontWeight: '600', color: '#dc3545', marginBottom: '12px' }}>Failed Details</div>
                <div style={{ fontSize: '12px', color: 'rgba(255, 255, 255, 0.7)', lineHeight: '1.6' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '8px' }}>
                        <span>Proposal ID:</span>
                        <span>{artwork.proposal?.id || 'N/A'}</span>
                    </div>
                    <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '8px' }}>
                        <span>Status:</span>
                        <span style={{ color: '#dc3545' }}>Failed</span>
                    </div>
                    <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '8px' }}>
                        <span>Created:</span>
                        <span>{formatDate(artwork.created_at)}</span>
                    </div>
                </div>
            </div>
        </>
    );
};

// ===== 메인 컴포넌트 =====
const NFTDetailPage = ({ isModal }) => {
    const { id } = useParams();
    const navigate = useNavigate();
    const [artwork, setArtwork] = useState(null);
    const [nft, setNft] = useState(null);
    const [loading, setLoading] = useState(true);
    const [listingInfo, setListingInfo] = useState(null);
    const [listing, setListing] = useState({ busy: false, msg: '' });
    const [currentUser, setCurrentUser] = useState(null);
    const [userInfo, setUserInfo] = useState(null);
    const [isMinting, setIsMinting] = useState(false);
    // 탭 상태 제거
    const [error, setError] = useState(null);
    const [marketHistory, setMarketHistory] = useState([]);
    const [historyLoading, setHistoryLoading] = useState(false);
    const [mySmartAccount, setMySmartAccount] = useState(null);
    const [voteThreshold, setVoteThreshold] = useState(10); // 기본값

    useEffect(() => {
        const fetchData = async () => {
            try {
                setLoading(true);
                
                // 현재 사용자 정보 가져오기
                const user = await getCurrentUser();
                setUserInfo(user);
                
                // 투표 임계값 가져오기
                const threshold = await getVoteThreshold();
                setVoteThreshold(threshold);
                
                const artworkDetail = await getArtworkDetail(id);
                setArtwork(artworkDetail.artwork);

                // 민팅 여부 보강 판단: DB status 외에 token_id/proposal 기반으로도 체크
                const hasToken = artworkDetail.artwork?.token_id !== null && artworkDetail.artwork?.token_id !== undefined;
                const mintedInDb = artworkDetail.artwork?.status === 'minted';
                const mintedInProposal = !!artworkDetail.artwork?.proposal?.nft_minted || !!artworkDetail.artwork?.proposal?.nft_token_id;

                if (mintedInDb || hasToken || mintedInProposal) {
                    const targetId = artworkDetail.artwork?.id;
                    try {
                        const nftDetail = await getNFTDetail(targetId);
                        setNft(nftDetail.nft);
                        // NFT 데이터를 artwork에 병합
                        setArtwork(prev => {
                            const merged = {
                                ...prev,
                                ...nftDetail.nft,
                                status: 'minted',
                                token_id: nftDetail.nft && (nftDetail.nft.token_id !== null && nftDetail.nft.token_id !== undefined) ? nftDetail.nft.token_id : prev.token_id,
                                transaction_hash: nftDetail.nft && nftDetail.nft.transaction_hash != null ? nftDetail.nft.transaction_hash : prev.transaction_hash,
                                artist_address: nftDetail.nft && nftDetail.nft.artist_address != null ? nftDetail.nft.artist_address : prev.artist_address
                            };
                            return merged;
                        });
                        try {
                            const tid = nftDetail.nft?.token_id;
                            if (tid !== null && tid !== undefined) {
                                const l = await getListing(tid);
                                setListingInfo(l.success ? l.listing : null);
                            }
                        } catch {}
                        try {
                            const tid = nftDetail.nft?.token_id;
                            if (tid !== null && tid !== undefined) {
                                setHistoryLoading(true);
                                const h = await getListingHistory(tid);
                                if (h.success) setMarketHistory(h.history || []);
                            }
                        } catch {} finally {
                            setHistoryLoading(false);
                        }
                    } catch (e) {
                        console.log('NFT detail fetch fallback failed:', e.message);
                    }
                }
            } catch (error) {
                console.error('Failed to load details:', error);
            } finally {
                setLoading(false);
            }
        };
        fetchData();
    }, [id]);

    useEffect(() => {
        (async () => {
            try {
                const me = await getCurrentUser();
                if (me?.success) setCurrentUser(me.user);
            } catch {}
        })();
    }, []);

    // 현재 사용자의 Smart Account 예측 주소 가져오기 (셀러 비교용)
    useEffect(() => {
        const eoa = (currentUser?.eoa_address || currentUser?.wallet_address || '').trim();
        if (!eoa) return;
        (async () => {
            try {
                const res = await getSmartAccountPredict(eoa);
                if (res?.success && res.smartAccount) setMySmartAccount(res.smartAccount);
            } catch {}
        })();
    }, [currentUser]);

    useEffect(() => {
        if (artwork) {
            console.log('NFTDetailPage artwork:', artwork);
            console.log('NFTDetailPage artwork.token_id:', artwork.token_id);
            console.log('NFTDetailPage artwork.proposal?.nft_token_id:', artwork.proposal?.nft_token_id);
            console.log('NFTDetailPage nft:', nft);
        }
    }, [artwork, nft]);

    const handleClose = () => {
        navigate(-1); // 이전 페이지로 돌아가기
    };

    const handleMinting = async (proposalId) => {
        if (!proposalId) {
            alert('제안 정보를 찾을 수 없습니다.');
            return;
        }

        console.log('민팅 시작 - userInfo:', userInfo);
        console.log('민팅 시작 - currentUser:', currentUser);

        try {
            setIsMinting(true);
            
            // userInfo가 없으면 currentUser를 사용
            const user = userInfo?.user || userInfo || currentUser;
            console.log('사용할 사용자 정보:', user);
            
                       if (user?.login_type === 'metamask') {
               // MetaMask 사용자
               console.log('MetaMask로 민팅 진행');
               
               try {
                   // 1. 백엔드에서 UserOperation 생성
                   console.log('UserOperation 생성 중...');
                   const userOpResponse = await createUserOperation(proposalId);
                   
                   if (!userOpResponse.success) {
                       alert('UserOperation 생성에 실패했습니다: ' + (userOpResponse.error || 'Unknown error'));
                       return;
                   }
                   
                   const { userOp, userOpHash } = userOpResponse;
                   console.log('생성된 UserOperation:', userOp);
                   console.log('UserOperation Hash:', userOpHash);
                   
                   // 2. MetaMask로 UserOperation Hash 서명
                   console.log('MetaMask로 서명 중...');
                   if (!window.ethereum) {
                       alert('MetaMask가 설치되지 않았습니다.');
                       return;
                   }
                   
                   const accounts = await window.ethereum.request({ method: 'eth_requestAccounts' });
                   const account = accounts[0];
                   
                   // UserOperation Hash를 bytes로 변환하여 서명
                   const messageBytes = ethers.getBytes(userOpHash);
                   const signature = await window.ethereum.request({
                       method: 'personal_sign',
                       params: [ethers.hexlify(messageBytes), account]
                   });
                   
                   console.log('서명 완료:', signature);
                   
                   // 3. 서명된 UserOperation으로 민팅 실행
                   console.log('서명된 UserOperation으로 민팅 실행 중...');
                   const response = await executeMinting(proposalId, null, signature);
                   
                   if (response.success) {
                       alert('NFT 민팅이 성공적으로 완료되었습니다!');
                       // 페이지 새로고침
                       window.location.reload();
                   } else {
                       alert('민팅에 실패했습니다: ' + (response.error || 'Unknown error'));
                   }
               } catch (error) {
                   console.error('MetaMask 민팅 오류:', error);
                   alert('민팅에 실패했습니다: ' + (error.message || 'Unknown error'));
               }
           } else {
                // Google 사용자
                console.log('Google로 민팅 진행');
                const password = window.prompt('Please enter your wallet password:') || '';
                if (!password) {
                    setIsMinting(false);
                    return;
                }
                
                const response = await executeMinting(proposalId, password);
                if (response.success) {
                    alert('NFT 민팅이 성공적으로 완료되었습니다!');
                    // 페이지 새로고침
                    window.location.reload();
                } else {
                    alert('민팅에 실패했습니다: ' + (response.error || 'Unknown error'));
                }
            }
        } catch (error) {
            console.error('민팅 오류:', error);
            alert('민팅에 실패했습니다: ' + (error.message || 'Unknown error'));
        } finally {
            setIsMinting(false);
        }
    };

    const handleList = async () => {
        if (!nft || nft.token_id === null || nft.token_id === undefined) {
            alert('NFT 정보를 찾을 수 없습니다.');
            return;
        }
        
        // 작품 생성 시 설정한 가격 사용
        let price = '';
        if (artwork?.proposal?.initial_price_units) {
            // initial_price_units는 6자리 소수점 단위이므로 AXC 단위로 변환
            price = (Number(artwork.proposal.initial_price_units) / 1e6).toString();
        } else {
            // 가격이 설정되지 않은 경우 기본값 사용
            price = '10';
        }
        
        let password = '';
        try {
            if (currentUser?.login_type === 'google') {
                password = window.prompt('Please enter your Google wallet password (leave blank to cancel)') || '';
                if (!password) return;
            }
            setListing({ busy: true, msg: 'Listing...' });
            const res = await listNFT(nft.token_id, price, password);
            if (res.success) {
                setListing({ busy: false, msg: 'Listed successfully' });
                try {
                    const l = await getListing(nft.token_id);
                    setListingInfo(l.success ? l.listing : null);
                } catch {}
                alert('Sale registration completed! Check the On Sale tab in your Profile page.');
                navigate('/profile?tab=onSale&refresh=true', { replace: true });
            } else {
                setListing({ busy: false, msg: res.error || 'List failed' });
                alert('등록 실패: ' + (res.error || 'List failed'));
            }
        } catch (e) {
            console.error(e);
            setListing({ busy: false, msg: 'List error' });
            alert('등록 실패: ' + (e.message || 'List error'));
        }
    };

    const handleCancelListing = async () => {
        if (!nft || nft.token_id === null || nft.token_id === undefined) {
            alert('NFT 정보를 찾을 수 없습니다.');
            return;
        }
        let password = '';
        try {
            if (currentUser?.login_type === 'google') {
                password = window.prompt('Please enter your Google wallet password (leave blank to cancel)') || '';
                if (!password) return;
            }
            setListing({ busy: true, msg: 'Cancelling...' });
            const res = await cancelListing(nft.token_id, password);
            if (res.success) {
                setListing({ busy: false, msg: 'Cancelled' });
                try {
                    const l = await getListing(nft.token_id);
                    setListingInfo(l.success ? l.listing : null);
                } catch {}
                alert('리스트가 취소되었습니다.');
            } else {
                setListing({ busy: false, msg: res.error || 'Cancel failed' });
                alert('취소 실패: ' + (res.error || 'Cancel failed'));
            }
        } catch (e) {
            console.error(e);
            setListing({ busy: false, msg: 'Cancel error' });
            alert('취소 실패: ' + (e.message || 'Cancel error'));
        }
    };

    const handleBuy = async () => {
        if (!nft || nft.token_id === null || nft.token_id === undefined) {
            alert('NFT information not found.');
            return;
        }
        
        // 가격 확인
        if (!listingInfo || !listingInfo.price) {
            alert('Price information not available.');
            return;
        }
        
        const price = (Number(listingInfo.price) / 1e6).toFixed(6);
        const confirmBuy = window.confirm(`Are you sure you want to buy this NFT for ${price} AXC?`);
        if (!confirmBuy) return;
        
        let password = '';
        try {
            if (currentUser?.login_type === 'google') {
                password = window.prompt('Please enter your Google wallet password (leave blank to cancel)') || '';
                if (!password) return;
            }
            setListing({ busy: true, msg: 'Buying...' });
            const res = await buyNFT(nft.token_id, password);
            if (res.success) {
                alert('Purchase completed!');
                try {
                    const l = await getListing(nft.token_id);
                    setListingInfo(l.success ? l.listing : null);
                } catch {}
                try {
                    setHistoryLoading(true);
                    const h = await getListingHistory(nft.token_id);
                    if (h.success) setMarketHistory(h.history || []);
                } catch {} finally {
                    setHistoryLoading(false);
                }
                navigate('/profile?tab=mynfts&sub=purchased&refresh=true', { replace: true });
            } else {
                alert('Purchase failed: ' + (res.error || 'Buy failed'));
            }
        } catch (e) {
            console.error(e);
            alert('Purchase failed: ' + (e.message || 'Buy error'));
        } finally {
            setListing({ busy: false, msg: '' });
        }
    };

    const renderArtworkDetail = () => {
        if (!artwork) return null;
        
        if (artwork.status === 'minted') {
            return <MintedArtworkDetail artwork={artwork} listingInfo={listingInfo} marketHistory={marketHistory} historyLoading={historyLoading} voteThreshold={voteThreshold} />;
        } else if (artwork.status === 'approved') {
            // 민팅 전(approved)에는 투표 히스토리 중심 모달을 사용
            return <VotingArtworkDetail artwork={artwork} voteThreshold={voteThreshold} />;
        } else if (artwork.status === 'failed') {
            return <FailedArtworkDetail artwork={artwork} />;
        } else {
            return <VotingArtworkDetail artwork={artwork} voteThreshold={voteThreshold} />;
        }
    };

    // 이미지 섹션 높이에 맞춰 정보 섹션 높이를 맞춤
    const imageSectionRef = React.useRef(null);
    const imageRef = React.useRef(null);
    const [infoHeight, setInfoHeight] = useState(0);
    const handleImageLoad = () => {
        if (imageRef.current) setInfoHeight(imageRef.current.clientHeight);
    };
    React.useEffect(() => {
        const onResize = () => {
            if (imageRef.current) setInfoHeight(imageRef.current.clientHeight);
        };
        window.addEventListener('resize', onResize);
        return () => window.removeEventListener('resize', onResize);
    }, []);

    if (loading) {
        return (
            <ModalOverlay>
                <ModalContainer>
                    <div style={{ padding: '32px', textAlign: 'center', color: '#fff' }}>Loading...</div>
                </ModalContainer>
            </ModalOverlay>
        );
    }

    if (error) {
        return (
            <ModalOverlay>
                <ModalContainer>
                    <div style={{ padding: '32px', textAlign: 'center', color: '#fff' }}>Error: {error}</div>
                </ModalContainer>
            </ModalOverlay>
        );
    }

    if (!artwork) {
        return (
            <ModalOverlay>
                <ModalContainer>
                    <div style={{ padding: '32px', textAlign: 'center', color: '#fff' }}>Artwork not found</div>
                </ModalContainer>
            </ModalOverlay>
        );
    }

    return (
        <ModalOverlay onClick={handleClose}>
            <ModalContainer onClick={(e) => e.stopPropagation()}>
                <ModalHeader>
                    <div></div>
                    <CloseButton onClick={handleClose}>×</CloseButton>
                </ModalHeader>
                <ModalContent>
                    <ContentLayout>
                        <ImageSection>
                            <ArtworkImage src={artwork.image_url} alt={artwork.title} />
                        </ImageSection>
                        <InfoSection>
                            <InfoCard>
                                <Section>
                                    {renderArtworkDetail()}
                                </Section>

                                <ActionBar>
                                  {/* token_id가 있고, 현재 활성 리스팅이 없고, 내가 소유자인 경우에만 노출 */}
                                  {(artwork.token_id !== null && artwork.token_id !== undefined) && (!listingInfo || !listingInfo.active) && (() => {
                                    // 소유권 확인: artwork의 owner_address와 현재 사용자 비교
                                    const owner = String(artwork?.owner_address || '').toLowerCase();
                                    const myCandidates = [
                                      String(mySmartAccount || '').toLowerCase(),
                                      String(currentUser?.eoa_address || '').toLowerCase(),
                                      String(currentUser?.wallet_address || '').toLowerCase()
                                    ].filter(Boolean);
                                    const isOwner = !!owner && myCandidates.some(a => a === owner);
                                    
                                    // 디버깅 로그 추가
                                    console.log('=== List for sale 소유권 확인 ===');
                                    console.log('Artwork owner:', owner);
                                    console.log('My candidates:', myCandidates);
                                    console.log('Current user:', currentUser);
                                    console.log('My smart account:', mySmartAccount);
                                    console.log('Is owner:', isOwner);
                                    
                                    return isOwner ? (
                                      <PrimaryButton onClick={handleList} disabled={listing.busy}>
                                        {listing.busy ? 'Listing...' : 'List for sale'}
                                      </PrimaryButton>
                                    ) : null;
                                  })()}
                                  {/* 리스팅되지 않은 NFT: 내가 소유자가 아니면 Buy 버튼 표시 */}
                                  {(artwork.token_id !== null && artwork.token_id !== undefined) && (!listingInfo || !listingInfo.active) && (() => {
                                    // 소유권 확인: artwork의 owner_address와 현재 사용자 비교
                                    const owner = String(artwork?.owner_address || '').toLowerCase();
                                    const myCandidates = [
                                      String(mySmartAccount || '').toLowerCase(),
                                      String(currentUser?.eoa_address || '').toLowerCase(),
                                      String(currentUser?.wallet_address || '').toLowerCase()
                                    ].filter(Boolean);
                                    const isOwner = !!owner && myCandidates.some(a => a === owner);
                                    
                                    // 내가 소유자가 아닌 경우 Buy 버튼 표시
                                    console.log('=== Buy 버튼 소유권 확인 ===');
                                    console.log('Artwork owner:', owner);
                                    console.log('My candidates:', myCandidates);
                                    console.log('Is owner:', isOwner);
                                    console.log('Show Buy button:', !isOwner);
                                    
                                    return !isOwner ? (
                                      <PrimaryButton onClick={handleBuy} disabled={listing.busy}>
                                        {listing.busy ? 'Processing...' : 'Buy'}
                                      </PrimaryButton>
                                    ) : null;
                                  })()}
                                  {/* 이미 리스팅된 경우: 내 리스팅이면 취소 버튼, 아니면 Buy 버튼 */}
                                  {(artwork.token_id !== null && artwork.token_id !== undefined) && listingInfo && listingInfo.active && (() => {
                                    const seller = String(listingInfo?.seller || '').toLowerCase();
                                    const myCandidates = [
                                      String(mySmartAccount || '').toLowerCase(),
                                      String(currentUser?.eoa_address || '').toLowerCase(),
                                      String(currentUser?.wallet_address || '').toLowerCase()
                                    ].filter(Boolean);
                                    const isMyListing = !!seller && myCandidates.some(a => a === seller);
                                    return isMyListing ? (
                                      <PrimaryButton onClick={handleCancelListing} disabled={listing.busy} style={{ background: '#ef4444' }}>
                                        {listing.busy ? 'Cancelling...' : 'Cancel listing'}
                                      </PrimaryButton>
                                    ) : (
                                      <PrimaryButton onClick={handleBuy} disabled={listing.busy}>
                                        {listing.busy ? 'Processing...' : 'Buy'}
                                      </PrimaryButton>
                                    );
                                  })()}
                                  {/* token_id가 없고, 승인 상태일 때만 민팅 버튼 노출 */}
                                  {((artwork.token_id === null || artwork.token_id === undefined) && artwork.status === 'approved' && artwork.proposal) && (
                                    <PrimaryButton 
                                      onClick={() => handleMinting(artwork.proposal.id)}
                                      disabled={isMinting}
                                      style={{ background: '#8b5cf6' }}
                                    >
                                      {isMinting ? 'Minting...' : 'Mint NFT'}
                                    </PrimaryButton>
                                  )}
                                </ActionBar>

                            </InfoCard>
                        </InfoSection>
                    </ContentLayout>
                </ModalContent>
            </ModalContainer>
        </ModalOverlay>
    );
};

export default NFTDetailPage; 