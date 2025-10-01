const express = require('express');
const router = express.Router();
const { getCurrentUser } = require('../utils/auth');
const { checkVoteThreshold } = require('../services/mintingService');
const contractManager = require('../utils/contractManager');
const db = require('../models');

// 모든 요청에 대한 로깅 미들웨어
router.use((req, res, next) => {
    console.log(`[${new Date().toISOString()}] ${req.method} ${req.path} - Body:`, req.body);
    next();
});

// 투표 임계값 조회
router.get('/threshold', async (req, res) => {
    try {
        const threshold = Number(process.env.VOTE_THRESHOLD) || 10;
        res.json({ threshold });
    } catch (error) {
        console.error('임계값 조회 실패:', error);
        res.status(500).json({ error: 'Failed to get vote threshold' });
    }
});

// 투표 목록 조회
router.get('/', async (req, res) => {
    try {
        const proposals = await db.Proposal.findAll({
            include: [
                {
                    model: db.Artwork,
                    as: 'artwork'
                },
                {
                    model: db.Vote,
                    as: 'votes'
                }
            ],
            order: [['createdAt', 'DESC']]
        });
        res.json(proposals);
    } catch (error) {
        console.error(error);
        res.status(500).json({ error: 'Failed to fetch proposals' });
    }
});

// 투표 상세 조회
router.get('/:id', async (req, res) => {
    try {
        const currentUser = await getCurrentUser(req);
        
        const proposal = await db.Proposal.findByPk(req.params.id, {
            include: [
                {
                    model: db.Artwork,
                    as: 'artwork',
                    include: [
                        {
                            model: db.User,
                            as: 'User'
                        }
                    ]
                },
                {
                    model: db.Vote,
                    as: 'votes'
                }
            ]
        });

        if (!proposal) {
            return res.status(404).json({ error: 'Proposal not found' });
        }

        // 현재 사용자의 투표 상태 확인
        let userVote = null;
        if (currentUser) {
            console.log('Checking vote for user:', currentUser.userId, 'proposal:', req.params.id);
            const userVoteRecord = await db.Vote.findOne({
                where: {
                    proposal_id_fk: req.params.id,
                    voter_user_id_fk: currentUser.userId
                }
            });
            console.log('User vote record:', userVoteRecord);
            if (userVoteRecord) {
                userVote = userVoteRecord.vote_type;
                console.log('User vote type:', userVote);
            }
        }

        // 응답에 사용자 투표 상태 추가
        const response = proposal.toJSON();
        response.userVote = userVote;
        console.log('Final response userVote:', response.userVote);

        res.json(response);
    } catch (error) {
        console.error(error);
        res.status(500).json({ error: 'Failed to fetch proposal' });
    }
});

// 투표하기
router.post('/:id/vote', async (req, res) => {
    try {
        const currentUser = await getCurrentUser(req);
        if (!currentUser || !currentUser.userId) {
            return res.status(401).json({ error: 'Authentication required' });
        }

        const { voteType } = req.body;
        const proposalId = Number(req.params.id);

        if (!['for', 'against'].includes(voteType)) {
            return res.status(400).json({ error: 'Invalid vote type' });
        }

        // 제안 및 작품 조회 (자기 작품 투표 금지)
        const proposal = await db.Proposal.findByPk(proposalId, {
            include: [{ model: db.Artwork, as: 'artwork' }]
        });
        if (!proposal) {
            return res.status(404).json({ error: 'Proposal not found' });
        }
        if (proposal.artwork && proposal.artwork.user_id_fk === currentUser.userId) {
            return res.status(403).json({ error: 'You cannot vote on your own artwork' });
        }

        // 중복 투표 확인 (현재 로그인 사용자 기준)
        const existingVote = await db.Vote.findOne({
            where: {
                proposal_id_fk: proposalId,
                voter_user_id_fk: currentUser.userId
            }
        });
        if (existingVote) {
            return res.status(400).json({ error: '이미 투표한 제안입니다.' });
        }

        // 투표 생성
        await db.Vote.create({
            proposal_id_fk: proposalId,
            voter_user_id_fk: currentUser.userId,
            vote_type: voteType
        });

        // 투표 임계값 확인 및 상태 동시 갱신(멱등)
        const thresholdResult = await checkVoteThreshold(proposalId);
        if (thresholdResult && thresholdResult.readyForMinting) {
            const p = await db.Proposal.findByPk(proposalId, { include: [{ model: db.Artwork, as: 'artwork' }] });
            if (p) {
                // Proposal 승인 갱신(멱등)
                if (p.status === 'active') {
                    await p.update({
                        status: 'approved',
                        result_approved: true,
                        result_votes_for: thresholdResult.voteCount,
                        result_total_votes: (p.result_total_votes || 0) + 1
                    });
                }
                // Artwork 승인 갱신(멱등)
                if (p.artwork && p.artwork.status === 'pending') {
                    await p.artwork.update({ status: 'approved' });
                }
            }
        }

        return res.json({ success: true, message: 'Vote recorded successfully' });
    } catch (error) {
        console.error(error);
        return res.status(500).json({ error: 'Failed to record vote' });
    }
});

// 민팅 실행
router.post('/:id/mint', async (req, res) => {
    try {
        const currentUser = await getCurrentUser(req);
        if (!currentUser) {
            return res.status(401).json({ error: 'Authentication required' });
        }

        const proposalId = req.params.id;
        const { password } = req.body;

        // 제안서 조회 (Artwork 포함)
        const proposal = await db.Proposal.findByPk(proposalId, {
            include: [
                {
                    model: db.User,
                    as: 'author'
                },
                {
                    model: db.Artwork,
                    as: 'artwork'
                }
            ]
        });

        if (!proposal) {
            return res.status(404).json({ error: 'Proposal not found' });
        }

        // 이미 민팅되었는지 사전 가드
        if (proposal.nft_minted || (proposal.artwork && proposal.artwork.status === 'minted')) {
            return res.status(409).json({ error: '이미 민팅된 작품입니다.' });
        }

        // 작가 권한 확인
        if (proposal.author.id !== currentUser.userId) {
            return res.status(403).json({ error: "작품 작가만 민팅을 실행할 수 있습니다." });
        }

        // 투표 임계값 확인
        const thresholdResult = await checkVoteThreshold(proposalId);
        if (!thresholdResult.readyForMinting) {
            return res.status(400).json({ 
                error: "민팅 조건이 충족되지 않았습니다." 
            });
        }

        // 작가 지갑 주소 가져오기
        const artistAddress = await getArtistWalletAddress(currentUser.user);
        if (!artistAddress) {
            return res.status(400).json({ error: '작가 지갑 주소를 찾을 수 없습니다.' });
        }

        // 사용자 타입 결정
        const userType = currentUser.loginType === 'google' ? 'google' : 'metamask';

        // 구글 사용자: 비밀번호 기반 월렛 생성하여 서버 서명에 사용
        let signerOrSignature = null;
        if (userType === 'google') {
            if (!password) {
                return res.status(400).json({ error: '구글 로그인 사용자는 비밀번호가 필요합니다.' });
            }
            const { createPasswordBasedWallet } = require('../utils/walletGenerator');
            // provider는 서명에는 필수가 아니지만, 일관성을 위해 서버 provider를 사용하지 않고 로컬 월렛 사용
            signerOrSignature = createPasswordBasedWallet(currentUser.user.google_id, password);
        } else {
            // 메타마스크 사용자: 클라이언트에서 전달한 서명 사용
            signerOrSignature = req.body.signature || null;
        }

        // tokenURI 설정 - 실제 IPFS 메타데이터 URI 사용
        const tokenURI = proposal.artwork?.metadata_ipfs_uri || proposal.artwork_url || `ipfs://QmDefaultTokenURI_${proposalId}`;
        console.log('Token URI 설정:', tokenURI);

        // 민팅 실행
        const mintResult = await contractManager.mintApprovedArtwork(
            artistAddress,
            proposalId,
            tokenURI,
            thresholdResult.voteCount,
            signerOrSignature,
            userType
        );

        if (!mintResult.success) {
            return res.status(500).json({ error: `민팅 실패: ${mintResult.error}` });
        }

        // 작품 상태 업데이트 (token_id 중복 가드)
        if (proposal.artwork) {
            const tk = mintResult.tokenId;
            if (tk !== null && tk !== undefined) {
                const exists = await db.Artwork.findOne({ where: { token_id: tk } });
                if (exists && exists.id !== proposal.artwork.id) {
                    console.warn('[mint] token_id 중복 감지 → artwork.token_id 업데이트 보류:', tk);
                    await proposal.artwork.update({ 
                        status: 'minted',
                        owner_address: artistAddress,
                        is_purchased: false
                    });
                } else {
                    await proposal.artwork.update({ 
                        status: 'minted', 
                        token_id: tk,
                        owner_address: artistAddress,
                        is_purchased: false
                    });
                }
            } else {
                await proposal.artwork.update({ 
                    status: 'minted', 
                    token_id: null,
                    owner_address: artistAddress,
                    is_purchased: false
                });
            }
        }

        // 제안서 업데이트
        await proposal.update({
            nft_minted: true,
            nft_token_id: mintResult.tokenId || null,
            nft_transaction_hash: mintResult.transactionHash,
            minted_at: new Date(),
            artist_wallet_address: artistAddress
        });

        res.json({
            success: true,
            message: 'NFT 민팅이 완료되었습니다.',
            transactionHash: mintResult.transactionHash,
            tokenId: mintResult.tokenId
        });

    } catch (error) {
        console.error('Error executing minting:', error);
        res.status(500).json({ error: '민팅 실행 중 오류가 발생했습니다.' });
    }
});

// UserOperation Hash 생성 API
router.post('/:id/userop-hash', async (req, res) => {
    try {
        const currentUser = await getCurrentUser(req);
        if (!currentUser) {
            return res.status(401).json({ error: 'Authentication required' });
        }

        const proposalId = req.params.id;
        const { userOp } = req.body;

        if (!userOp) {
            return res.status(400).json({ error: 'UserOperation이 필요합니다.' });
        }

        // UserOperation Hash 생성
        const userOpHash = await contractManager.getUserOpHash(userOp);
        
        res.json({
            success: true,
            userOpHash
        });

    } catch (error) {
        console.error('Error generating UserOperation hash:', error);
        res.status(500).json({ error: 'UserOperation Hash 생성 중 오류가 발생했습니다.' });
    }
});

// MetaMask 사용자를 위한 UserOperation 생성 API
router.post('/:id/create-userop', async (req, res) => {
    try {
        console.log('=== createUserOperation 엔드포인트 시작 ===');
        
        const currentUser = await getCurrentUser(req);
        console.log('currentUser:', currentUser);
        
        if (!currentUser) {
            console.log('인증 실패: currentUser가 없음');
            return res.status(401).json({ error: 'Authentication required' });
        }

        const proposalId = req.params.id;
        console.log(`Creating UserOperation for proposal ${proposalId} by user ${currentUser.userId}`);

        // 프로포절 조회
        const proposal = await db.Proposal.findByPk(proposalId, {
            include: [
                {
                    model: db.Artwork,
                    as: 'artwork',
                    include: [
                        {
                            model: db.User,
                            as: 'User'
                        }
                    ]
                }
            ]
        });

        console.log('조회된 proposal:', proposal ? '존재함' : '없음');

        if (!proposal) {
            console.log('프로포절을 찾을 수 없음');
            return res.status(404).json({ error: 'Proposal not found' });
        }

        console.log('프로포절 정보:', {
            id: proposal.id,
            artwork: proposal.artwork ? {
                title: proposal.artwork.title,
                description: proposal.artwork.description,
                image_ipfs_uri: proposal.artwork.image_ipfs_uri
            } : '없음',
            user: proposal.artwork?.User ? {
                id: proposal.artwork.User.id,
                login_type: proposal.artwork.User.login_type,
                eoa_address: proposal.artwork.User.eoa_address,
                wallet_address: proposal.artwork.User.wallet_address
            } : '없음'
        });

        // 작가 지갑 주소 가져오기
        const artistWalletAddress = await getArtistWalletAddress(proposal.artwork.User);
        console.log('작가 지갑 주소:', artistWalletAddress);
        
        if (!artistWalletAddress) {
            console.log('작가 지갑 주소를 찾을 수 없음');
            return res.status(400).json({ error: 'Artist wallet address not found' });
        }

        // UserOperation 생성
        console.log('contractManager.createUserOperationForMinting 호출 시작');
        const userOpResult = await contractManager.createUserOperationForMinting(
            proposalId,
            artistWalletAddress,
            proposal.artwork.title,
            proposal.artwork.description,
            proposal.artwork.image_ipfs_uri
        );

        console.log('UserOperation 생성 결과:', userOpResult);

        if (userOpResult.success) {
            console.log('UserOperation 생성 성공');
            res.json({
                success: true,
                userOp: userOpResult.userOp,
                userOpHash: userOpResult.userOpHash
            });
        } else {
            console.log('UserOperation 생성 실패:', userOpResult.error);
            res.status(400).json({
                success: false,
                error: userOpResult.error
            });
        }

    } catch (error) {
        console.error('Error creating UserOperation:', error);
        res.status(500).json({
            success: false,
            error: 'Internal server error'
        });
    }
});

// 메타마스크 사용자를 위한 UserOperation 서명 API
router.post('/:id/sign-userop', async (req, res) => {
    try {
        const currentUser = await getCurrentUser(req);
        if (!currentUser) {
            return res.status(401).json({ error: 'Authentication required' });
        }

        const proposalId = req.params.id;
        const { signature } = req.body;

        if (!signature) {
            return res.status(400).json({ error: '서명이 필요합니다.' });
        }

        // 제안서 조회
        const proposal = await db.Proposal.findByPk(proposalId, {
            include: [
                {
                    model: db.User,
                    as: 'author'
                },
                {
                    model: db.Artwork,
                    as: 'artwork'
                }
            ]
        });

        if (!proposal) {
            return res.status(404).json({ error: 'Proposal not found' });
        }

        // 작가 권한 확인
        if (proposal.author.id !== currentUser.userId) {
            return res.status(403).json({ error: "작품 작가만 서명할 수 있습니다." });
        }

        // 투표 임계값 확인
        const thresholdResult = await checkVoteThreshold(proposalId);
        if (!thresholdResult.readyForMinting) {
            return res.status(400).json({ 
                error: "민팅 조건이 충족되지 않았습니다." 
            });
        }

        // 작가 지갑 주소 가져오기
        const artistAddress = await getArtistWalletAddress(currentUser.user);
        if (!artistAddress) {
            return res.status(400).json({ error: '작가 지갑 주소를 찾을 수 없습니다.' });
        }

        // tokenURI 설정
        const tokenURI = proposal.artwork?.metadata_ipfs_uri || proposal.artwork_url || `ipfs://QmDefaultTokenURI_${proposalId}`;

        // 민팅 실행 (메타마스크 사용자)
        const mintResult = await contractManager.mintApprovedArtwork(
            artistAddress,
            proposalId,
            tokenURI,
            thresholdResult.voteCount,
            signature,
            'metamask'
        );

        if (!mintResult.success) {
            return res.status(500).json({ error: `민팅 실패: ${mintResult.error}` });
        }

        // 작품 상태 업데이트
        if (proposal.artwork) {
            await proposal.artwork.update({
                status: 'minted',
                token_id: mintResult.tokenId || null,
                owner_address: artistAddress,
                is_purchased: false
            });
        }

        // 제안서 업데이트
        await proposal.update({
            nft_minted: true,
            nft_token_id: mintResult.tokenId || null,
            nft_transaction_hash: mintResult.transactionHash,
            minted_at: new Date(),
            artist_wallet_address: artistAddress
        });

        res.json({
            success: true,
            message: 'NFT 민팅이 완료되었습니다.',
            transactionHash: mintResult.transactionHash,
            tokenId: mintResult.tokenId
        });

    } catch (error) {
        console.error('Error executing minting with signature:', error);
        res.status(500).json({ error: '민팅 실행 중 오류가 발생했습니다.' });
    }
});

// UserOperation Hash 생성 API
router.post('/:id/userop-hash', async (req, res) => {
    try {
        const currentUser = await getCurrentUser(req);
        if (!currentUser) {
            return res.status(401).json({ error: 'Authentication required' });
        }

        const proposalId = req.params.id;
        const { userOp } = req.body;

        if (!userOp) {
            return res.status(400).json({ error: 'UserOperation이 필요합니다.' });
        }

        // 제안서 조회
        const proposal = await db.Proposal.findByPk(proposalId, {
            include: [
                {
                    model: db.User,
                    as: 'author'
                },
                {
                    model: db.Artwork,
                    as: 'artwork'
                }
            ]
        });

        if (!proposal) {
            return res.status(404).json({ error: 'Proposal not found' });
        }

        // 작가 권한 확인
        if (proposal.author.id !== currentUser.userId) {
            return res.status(403).json({ error: "작품 작가만 접근할 수 있습니다." });
        }

        // 투표 임계값 확인
        const thresholdResult = await checkVoteThreshold(proposalId);
        if (!thresholdResult.readyForMinting) {
            return res.status(400).json({ 
                error: "민팅 조건이 충족되지 않았습니다." 
            });
        }

        // 작가 지갑 주소 가져오기
        const artistAddress = await getArtistWalletAddress(currentUser.user);
        if (!artistAddress) {
            return res.status(400).json({ error: '작가 지갑 주소를 찾을 수 없습니다.' });
        }

        // UserOperation Hash 생성
        const contractManager = require('../utils/contractManager');
        const userOpHash = await contractManager.getUserOpHash(userOp);

        res.json({
            success: true,
            userOpHash: userOpHash
        });

    } catch (error) {
        console.error('Error generating UserOperation hash:', error);
        res.status(500).json({ error: 'UserOperation Hash 생성 중 오류가 발생했습니다.' });
    }
});

// 투표 상태 디버깅용
router.get('/:id/debug', async (req, res) => {
    try {
        const proposalId = req.params.id;
        
        const proposal = await db.Proposal.findByPk(proposalId, {
            include: [
                {
                    model: db.Vote,
                    as: 'votes'
                },
                {
                    model: db.Artwork,
                    as: 'artwork'
                }
            ]
        });

        if (!proposal) {
            return res.status(404).json({ error: 'Proposal not found' });
        }

        const votesFor = proposal.votes ? proposal.votes.filter(vote => vote.vote_type === 'for').length : 0;
        const votesAgainst = proposal.votes ? proposal.votes.filter(vote => vote.vote_type === 'against').length : 0;
        const threshold = process.env.VOTE_THRESHOLD || 10;
        const readyForMinting = votesFor >= threshold;

        console.log(`=== 투표 디버깅 정보 ===`);
        console.log(`제안 ID: ${proposalId}`);
        console.log(`찬성 투표: ${votesFor}`);
        console.log(`반대 투표: ${votesAgainst}`);
        console.log(`임계값: ${threshold}`);
        console.log(`민팅 준비됨: ${readyForMinting}`);
        console.log(`작품 상태: ${proposal.artwork ? proposal.artwork.status : 'unknown'}`);
        console.log(`전체 투표 수: ${proposal.votes ? proposal.votes.length : 0}`);

        res.json({
            success: true,
            proposalId,
            votesFor,
            votesAgainst,
            totalVotes: votesFor + votesAgainst,
            threshold,
            readyForMinting,
            artworkStatus: proposal.artwork ? proposal.artwork.status : 'unknown',
            allVotes: proposal.votes ? proposal.votes.map(v => ({ id: v.id, type: v.vote_type, voter: v.voter_user_id_fk })) : []
        });
    } catch (error) {
        console.error(error);
        res.status(500).json({ error: 'Failed to get vote debug info' });
    }
});

// 투표 상태 수동 업데이트
router.post('/:id/update-status', async (req, res) => {
    try {
        const proposalId = req.params.id;
        
        const proposal = await db.Proposal.findByPk(proposalId, {
            include: [
                {
                    model: db.Vote,
                    as: 'votes'
                },
                {
                    model: db.Artwork,
                    as: 'artwork'
                }
            ]
        });

        if (!proposal) {
            return res.status(404).json({ error: 'Proposal not found' });
        }

        const votesFor = proposal.votes ? proposal.votes.filter(vote => vote.vote_type === 'for').length : 0;
        const threshold = process.env.VOTE_THRESHOLD || 10;
        const readyForMinting = votesFor >= threshold;

        console.log(`=== 투표 상태 업데이트 ===`);
        console.log(`제안 ID: ${proposalId}`);
        console.log(`찬성 투표: ${votesFor}/${threshold}`);
        console.log(`민팅 준비됨: ${readyForMinting}`);

        if (readyForMinting && proposal.artwork && proposal.artwork.status === 'pending') {
            await proposal.artwork.update({
                status: 'approved'
            });
            console.log(`작품 ${proposal.artwork.id} 상태를 'approved'로 업데이트했습니다.`);
            
            res.json({
                success: true,
                message: '작품 상태가 approved로 업데이트되었습니다.',
                votesFor,
                threshold,
                artworkStatus: 'approved'
            });
        } else {
            res.json({
                success: true,
                message: '업데이트가 필요하지 않습니다.',
                votesFor,
                threshold,
                readyForMinting,
                artworkStatus: proposal.artwork ? proposal.artwork.status : 'unknown'
            });
        }
    } catch (error) {
        console.error(error);
        res.status(500).json({ error: 'Failed to update vote status' });
    }
});

// 사용자의 민팅 대기 목록 조회
router.get('/user/pending-mints', async (req, res) => {
    try {
        const currentUser = await getCurrentUser(req);
        if (!currentUser) {
            return res.status(401).json({ error: 'Authentication required' });
        }

        console.log('=== Pending Mints 조회 ===');
        console.log('currentUser.userId:', currentUser.userId);

        const pendingMints = await db.Proposal.findAll({
            where: {
                created_by: currentUser.userId,
                nft_minted: false
            },
            include: [
                {
                    model: db.Artwork,
                    as: 'artwork'
                },
                {
                    model: db.Vote,
                    as: 'votes'
                }
            ],
            order: [['createdAt', 'DESC']]
        });

        const mintingReadyProposals = [];
        
        for (const proposal of pendingMints) {
            const voteCount = proposal.votes ? proposal.votes.filter(v => v.vote_type === 'for').length : 0;
            const threshold = process.env.VOTE_THRESHOLD || 10;
            
            console.log(`Proposal ${proposal.id}: voteCount=${voteCount}, threshold=${threshold}`);
            
            if (voteCount >= threshold) {
                const votesFor = proposal.votes ? proposal.votes.filter(v => v.vote_type === 'for').length : 0;
                const votesAgainst = proposal.votes ? proposal.votes.filter(v => v.vote_type === 'against').length : 0;
                
                mintingReadyProposals.push({
                    id: proposal.id,
                    title: proposal.artwork?.title || 'Untitled',
                    description: proposal.artwork?.description || '',
                    imageUrl: proposal.artwork?.image_ipfs_uri || '',
                    status: proposal.status,
                    votesFor,
                    votesAgainst,
                    totalVotes: votesFor + votesAgainst,
                    threshold,
                    mintingReady: true,
                    createdAt: proposal.createdAt
                });
            }
        }

        res.json({ 
            success: true, 
            pendingMints: mintingReadyProposals,
            count: mintingReadyProposals.length
        });

    } catch (error) {
        console.error(error);
        res.status(500).json({ error: 'Failed to fetch pending mints' });
    }
});

// DB 상태 확인용 디버깅 엔드포인트
router.get('/debug/db-status', async (req, res) => {
    try {
        console.log('=== DB 상태 확인 시작 ===');
        
        // 1. 전체 Artwork 수 확인
        const totalArtworks = await db.Artwork.count();
        console.log('전체 Artwork 수:', totalArtworks);
        
        // 2. status별 Artwork 수 확인
        const statusCounts = await db.Artwork.findAll({
            attributes: [
                'status',
                [db.sequelize.fn('COUNT', db.sequelize.col('id')), 'count']
            ],
            group: ['status']
        });
        console.log('Status별 Artwork 수:', statusCounts.map(s => ({ status: s.status, count: s.dataValues.count })));
        
        // 3. minted 상태인 Artwork 상세 확인
        const mintedArtworks = await db.Artwork.findAll({
            where: { status: 'minted' },
            include: [
                {
                    model: db.User,
                    as: 'User',
                    attributes: ['id', 'display_name', 'wallet_address']
                }
            ],
            limit: 5
        });
        
        console.log('Minted Artwork 상세 (최대 5개):', mintedArtworks.map(art => ({
            id: art.id,
            title: art.title,
            status: art.status,
            token_id: art.token_id,
            user_id_fk: art.user_id_fk,
            User: art.User ? {
                id: art.User.id,
                display_name: art.User.display_name,
                wallet_address: art.User.wallet_address
            } : 'User 없음'
        })));
        
        // 4. User 모델 확인
        const totalUsers = await db.User.count();
        console.log('전체 User 수:', totalUsers);
        
        res.json({
            success: true,
            totalArtworks,
            statusCounts: statusCounts.map(s => ({ status: s.status, count: s.dataValues.count })),
            mintedArtworksCount: mintedArtworks.length,
            mintedArtworksSample: mintedArtworks.map(art => ({
                id: art.id,
                title: art.title,
                status: art.status,
                token_id: art.token_id,
                user_id_fk: art.user_id_fk,
                hasUser: !!art.User
            })),
            totalUsers
        });
        
    } catch (error) {
        console.error('DB 상태 확인 오류:', error);
        res.status(500).json({ error: error.message });
    }
});

// NFT 확인 API
router.get('/nft/:tokenId', async (req, res) => {
    try {
        const { tokenId } = req.params;
        const result = await contractManager.checkMintedNFT(tokenId);
        
        if (result.success) {
            res.json({
                success: true,
                nft: result
            });
        } else {
            res.status(400).json({
                success: false,
                error: result.error
            });
        }
    } catch (error) {
        console.error('Error checking NFT:', error);
        res.status(500).json({
            success: false,
            error: 'Internal server error'
        });
    }
});



// 작가 지갑 주소 가져오기
const getArtistWalletAddress = async (user) => {
    try {
        // Google 사용자인 경우 - EOA 주소 우선 사용
        if (user.login_type === 'google' && user.eoa_address) {
            return user.eoa_address;
        }
        // MetaMask 사용자인 경우
        if (user.wallet_address && user.wallet_address !== '0x0000000000000000000000000000000000000000') {
            return user.wallet_address;
        }
        // Google 사용자인 경우 - 스마트 계정 생성/조회
        if (user.google_id && user.eoa_address) {
            const accountResult = await contractManager.createGoogleUserAccount(user.eoa_address);
            if (accountResult.success) {
                return accountResult.accountAddress;
            }
        }
        return null;
    } catch (error) {
        console.error('Error in getArtistWalletAddress:', error);
        return null;
    }
};

module.exports = router; 