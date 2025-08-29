import React from 'react';
import styled from 'styled-components';

const VoteStatsContainer = styled.div`
  margin-bottom: 20px;
`;

const VoteStats = styled.div`
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 16px;
  margin-bottom: 20px;
`;

const StatCard = styled.div`
  background: rgba(255, 255, 255, 0.05);
  border: 1px solid rgba(255, 255, 255, 0.1);
  border-radius: 12px;
  padding: 16px;
  text-align: center;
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
  text-transform: uppercase;
  letter-spacing: 0.5px;
  font-weight: 500;
  font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', 'Roboto', sans-serif;
`;

const ProgressSection = styled.div`
  margin-bottom: 20px;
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
  background: linear-gradient(135deg, #8b5cf6, #ec4899);
  width: ${props => props.percentage}%;
  transition: width 0.3s ease;
`;

const ProgressText = styled.div`
  display: flex;
  justify-content: space-between;
  font-size: 12px;
  color: rgba(255, 255, 255, 0.6);
  font-weight: 500;
  font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', 'Roboto', sans-serif;
`;

const VoteStatsComponent = ({ 
  votesFor = 0, 
  votesAgainst = 0, 
  totalVotes = 0, 
  minVotes = 0,
  showProgress = true 
}) => {
  const getProgressPercentage = () => {
    if (minVotes === 0) return 0;
    return Math.min((totalVotes / minVotes) * 100, 100);
  };

  return (
    <VoteStatsContainer>
      <VoteStats>
        <StatCard>
          <StatNumber>{votesFor}</StatNumber>
          <StatLabel>Votes For</StatLabel>
        </StatCard>
        <StatCard>
          <StatNumber>{votesAgainst}</StatNumber>
          <StatLabel>Votes Against</StatLabel>
        </StatCard>
      </VoteStats>

      {showProgress && (
        <ProgressSection>
          <ProgressBar>
            <ProgressFill percentage={getProgressPercentage()} />
          </ProgressBar>
          <ProgressText>
            <span>{totalVotes} votes cast</span>
            <span>{minVotes} minimum required</span>
          </ProgressText>
        </ProgressSection>
      )}
    </VoteStatsContainer>
  );
};

export default VoteStatsComponent; 