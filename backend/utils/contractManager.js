require('dotenv').config();
const ethers = require('ethers');
const path = require('path');
const fs = require('fs');
const db = require('../models');

// 간단 캐시 (TTL)
let __listingsCache = { data: null, updatedAt: 0 };
const LISTINGS_TTL_MS = 15000; // 15s

// 환경 변수에서 컨트랙트 주소들 가져오기
const ENTRYPOINT_ADDRESS = process.env.ENTRYPOINT_ADDRESS;
const PAYMASTER_ADDRESS = process.env.PAYMASTER_ADDRESS;
const SMART_ACCOUNT_FACTORY_ADDRESS = process.env.SMART_ACCOUNT_FACTORY_ADDRESS;
const ARTWORK_NFT_ADDRESS = process.env.ARTWORK_NFT_ADDRESS;
const AXC_ADDRESS = process.env.AXC_ADDRESS;
const MARKETPLACE_ADDRESS = process.env.MARKETPLACE_ADDRESS;

// 환경 변수 검증
if (!ENTRYPOINT_ADDRESS || !PAYMASTER_ADDRESS || !SMART_ACCOUNT_FACTORY_ADDRESS || 
    !ARTWORK_NFT_ADDRESS || !AXC_ADDRESS || !MARKETPLACE_ADDRESS) {
    console.error('❌ 필수 환경 변수가 설정되지 않았습니다!');
    console.error('ENTRYPOINT_ADDRESS:', ENTRYPOINT_ADDRESS);
    console.error('PAYMASTER_ADDRESS:', PAYMASTER_ADDRESS);
    console.error('SMART_ACCOUNT_FACTORY_ADDRESS:', SMART_ACCOUNT_FACTORY_ADDRESS);
    console.error('ARTWORK_NFT_ADDRESS:', ARTWORK_NFT_ADDRESS);
    console.error('AXC_ADDRESS:', AXC_ADDRESS);
    console.error('MARKETPLACE_ADDRESS:', MARKETPLACE_ADDRESS);
    process.exit(1);
}

console.log('✅ 모든 컨트랙트 주소가 환경 변수에서 로드되었습니다:');
console.log('ENTRYPOINT_ADDRESS:', ENTRYPOINT_ADDRESS);
console.log('PAYMASTER_ADDRESS:', PAYMASTER_ADDRESS);
console.log('SMART_ACCOUNT_FACTORY_ADDRESS:', SMART_ACCOUNT_FACTORY_ADDRESS);
console.log('ARTWORK_NFT_ADDRESS:', ARTWORK_NFT_ADDRESS);
console.log('AXC_ADDRESS:', AXC_ADDRESS);
console.log('MARKETPLACE_ADDRESS:', MARKETPLACE_ADDRESS);

let provider, serverWallet, artworkNFT, smartAccountFactory, global, axcToken, marketplace;
// READ TTL 캐시들
const readCache = {
    code: new Map(), // key: address.lower -> { at, data }
    listing: new Map(), // key: tokenId -> { at, data }
    owner: new Map(), // key: tokenId -> { at, data }
    axc: new Map() // key: address.lower -> { at, data }
};
const TTL = {
    code: 15000,
    listing: 10000,
    owner: 15000,
    axc: 10000
};

// EOA → SmartAccount 캐시
const smartAccountCache = new Map();

// Paymaster 스폰서 등록 결과 TTL 캐시(중복 호출 방지)
const SPONSOR_TTL_MS = 10 * 60 * 1000; // 10분
const sponsorCache = new Map(); // key: address(lowercase) => { ok: boolean, at: number }

// Listing history 결과 TTL 캐시(중복 getLogs 방지)
const LISTING_HISTORY_TTL_MS = 30 * 1000; // 30초
const listingHistoryCache = new Map(); // key: tokenId(string) => { at: number, data: any[] }
const inflight = {
    code: new Map(), // key: address.lower -> Promise<string>
    history: new Map() // key: tokenId.string -> Promise<any>
};

const initialize = async () => {
    try {
        provider = new ethers.JsonRpcProvider(process.env.RPC_URL, { name: 'sepolia', chainId: 11155111 });
        serverWallet = new ethers.Wallet(process.env.PRIVATE_KEY, provider);
        
        const artifactsPath = path.join(__dirname, '../../contracts/artifacts/contracts');
        
        try {
            const entryPointAbi = JSON.parse(fs.readFileSync(path.join(artifactsPath, 'EntryPoint.sol/EntryPoint.json'))).abi;
            const paymasterAbi = JSON.parse(fs.readFileSync(path.join(artifactsPath, 'Paymaster.sol/Paymaster.json'))).abi;
            const smartAccountFactoryAbi = JSON.parse(fs.readFileSync(path.join(artifactsPath, 'SmartAccountFactory.sol/SmartAccountFactory.json'))).abi;
            const smartAccountAbi = JSON.parse(fs.readFileSync(path.join(artifactsPath, 'SmartAccount.sol/SmartAccount.json'))).abi;
            const artworkNFTAbi = JSON.parse(fs.readFileSync(path.join(artifactsPath, 'ArtworkNFT.sol/ArtworkNFT.json'))).abi;
            const axcAbi = JSON.parse(fs.readFileSync(path.join(artifactsPath, 'AixelCredit.sol/AixelCredit.json'))).abi;
            const marketAbi = JSON.parse(fs.readFileSync(path.join(artifactsPath, 'Marketplace.sol/Marketplace.json'))).abi;
            
            artworkNFT = new ethers.Contract(ARTWORK_NFT_ADDRESS, artworkNFTAbi, serverWallet);
            smartAccountFactory = new ethers.Contract(SMART_ACCOUNT_FACTORY_ADDRESS, smartAccountFactoryAbi, serverWallet);
            axcToken = new ethers.Contract(AXC_ADDRESS, axcAbi, serverWallet);
            marketplace = new ethers.Contract(MARKETPLACE_ADDRESS, marketAbi, serverWallet);
            
            global = { 
                ENTRYPOINT_ABI: entryPointAbi,
                PAYMASTER_ABI: paymasterAbi,
                SMART_ACCOUNT_ABI: smartAccountAbi,
                MARKETPLACE_ABI: marketAbi,
                AXC_ABI: axcAbi,
                SMART_ACCOUNT_FACTORY_ABI: smartAccountFactoryAbi
            };
            
            console.log('Contract Manager initialized successfully');
            return { success: true };
        } catch (abiError) {
            console.error('ABI loading failed:', abiError);
            return { success: false, error: 'Failed to load contract ABIs' };
        }
    } catch (error) {
        console.error('Contract Manager initialization failed:', error);
        return { success: false, error: error.message };
    }
};

const createGoogleUserAccount = async (eoaAddress) => {
    try {
        if (!smartAccountFactory) {
            return { success: false, error: 'SmartAccountFactory not initialized' };
        }

        const key = String(eoaAddress || '').toLowerCase();
        if (smartAccountCache.has(key)) {
            const cached = smartAccountCache.get(key);
            return { success: true, accountAddress: cached, ownerAddress: eoaAddress };
        }

        console.log('=== Smart Account 생성 시작 ===');
        console.log('EOA 주소:', eoaAddress);
        console.log('SmartAccountFactory 주소:', SMART_ACCOUNT_FACTORY_ADDRESS);
        
        // 간단하고 고정적인 salt 생성 (Google 사용자용)
        const userSalt = ethers.keccak256(ethers.toUtf8Bytes('google_user_' + eoaAddress));
        
        console.log('사용할 Salt:', userSalt);
        
        try {
            let predictedAddress;
            try {
                predictedAddress = await smartAccountFactory.getAccountBySalt(eoaAddress, userSalt);
                console.log('Factory 기반 예측 Smart Account 주소(getAccountBySalt):', predictedAddress);
                if (!predictedAddress || predictedAddress === ethers.ZeroAddress) {
                    throw new Error('Account not deployed yet');
                }
            } catch (e) {
                console.log('getAccountBySalt로 조회 실패/미배포 → CREATE2 수동 계산으로 폴백');
                const artifactsPath = path.join(__dirname, '../../contracts/artifacts/contracts');
                const smartAccountArtifact = JSON.parse(fs.readFileSync(path.join(artifactsPath, 'SmartAccount.sol/SmartAccount.json')));
                const creationCode = smartAccountArtifact.bytecode;
                const constructorArgs = ethers.AbiCoder.defaultAbiCoder().encode(
                    ["address", "address"],
                    [eoaAddress, ENTRYPOINT_ADDRESS]
                );
                const initCode = creationCode + constructorArgs.slice(2);
                const initCodeHash = ethers.keccak256(initCode);
                const create2Input = ethers.solidityPacked(
                    ["bytes1", "address", "bytes32", "bytes32"],
                    ["0xff", SMART_ACCOUNT_FACTORY_ADDRESS, userSalt, initCodeHash]
                );
                predictedAddress = ethers.getAddress("0x" + ethers.keccak256(create2Input).slice(-40));
                console.log('CREATE2 계산 예측 Smart Account 주소:', predictedAddress);
            }

            // 배포 여부 확인 (캐시 + RPC 재시도)
            const lower = predictedAddress.toLowerCase();
            const now = Date.now();
            let code;
            const cached = readCache.code.get(lower);
            if (cached && now - cached.at < TTL.code) {
                code = cached.data;
            } else {
                if (!inflight.code.has(lower)) {
                    inflight.code.set(lower, rpcCallWithRetry(() => provider.getCode(predictedAddress), { label: 'getCode(predicted)' }));
                }
                code = await inflight.code.get(lower);
                inflight.code.delete(lower);
                readCache.code.set(lower, { at: now, data: code });
            }

            // getAddress가 공장 주소를 반환하는 등 비정상 케이스 방지
            if (!code || code === '0x' || lower === String(SMART_ACCOUNT_FACTORY_ADDRESS).toLowerCase()) {
                console.log('Smart Account 미배포 → 배포 진행');
                const tx = await smartAccountFactory.createAccount(eoaAddress, userSalt);
                const rc = await tx.wait();
                console.log('배포 트랜잭션:', rc.hash);

                // 이벤트에서 실제 생성 주소 추출
                try {
                    const iface = new ethers.Interface(global.SMART_ACCOUNT_FACTORY_ABI);
                    for (const log of rc.logs || []) {
                        try {
                            const parsed = iface.parseLog({ topics: log.topics, data: log.data });
                            if (parsed.name === 'AccountCreated' && String(parsed.args[0]).toLowerCase() === String(eoaAddress).toLowerCase()) {
                                predictedAddress = parsed.args[1];
                                console.log('이벤트 기반 Smart Account 주소:', predictedAddress);
                                break;
                            }
                        } catch {}
                    }
                } catch (e) {
                    console.log('AccountCreated 이벤트 파싱 실패:', e && e.message);
                }

                // 배포 완료까지 코드 로드 대기 (RPC 지연 대비)
                const maxTries = 20;
                for (let i = 0; i < maxTries; i++) {
                    const c = await provider.getCode(predictedAddress);
                    if (c && c !== '0x') { break; }
                    await new Promise(r => setTimeout(r, 1500));
                }
            } else {
                console.log('Smart Account 이미 존재');
            }

            // 캐시에 저장하고 소유자 확인
            smartAccountCache.set(key, predictedAddress);
            const smartAccount = new ethers.Contract(predictedAddress, global.SMART_ACCOUNT_ABI, provider);
            const actualOwner = await smartAccount.owner();
            console.log('Smart Account 주소:', predictedAddress);
            console.log('Smart Account Owner:', actualOwner);
            console.log('예상 Owner:', eoaAddress);
            console.log('Owner 일치:', actualOwner.toLowerCase() === String(eoaAddress).toLowerCase());

            await addUserToPaymaster(predictedAddress);

            return {
                success: true,
                accountAddress: predictedAddress,
                ownerAddress: eoaAddress
            };

        } catch (contractError) {
            console.error('컨트랙트 호출 에러:', contractError);
            throw contractError;
        }
        
    } catch (error) {
        console.error('Smart Account 생성 실패:', error);
        return { success: false, error: error.message };
    }
};

const addUserToPaymaster = async (accountAddress) => {
    try {
        const lower = String(accountAddress || '').toLowerCase();
        const now = Date.now();
        const cached = sponsorCache.get(lower);
        if (cached && (now - cached.at) < SPONSOR_TTL_MS) {
            console.log(`[Paymaster] skip(addUser) cached OK for`, lower);
            return { success: true, cached: true };
        }

        console.log('[Paymaster] addSponsoredUser start →', accountAddress);
        const paymaster = new ethers.Contract(PAYMASTER_ADDRESS, global.PAYMASTER_ABI, serverWallet);

        // 사전 체크: 이미 등록되었는지 확인
        let isSponsored = false;
        try {
            isSponsored = await paymaster.sponsoredUsers(accountAddress);
            console.log('[Paymaster] pre-check sponsoredUsers:', isSponsored);
        } catch (e) {
            console.log('[Paymaster] pre-check failed:', e.message);
        }
        if (isSponsored) {
            sponsorCache.set(lower, { ok: true, at: now });
            console.log('[Paymaster] already sponsored → skip tx');
            return { success: true, already: true };
        }

        const t0 = Date.now();
        const tx = await paymaster.addSponsoredUser(accountAddress);
        const rc = await tx.wait();
        const ms = Date.now() - t0;
        console.log(`[Paymaster] addSponsoredUser done hash=${rc.hash} (${ms}ms)`);

        sponsorCache.set(lower, { ok: true, at: Date.now() });
        return { success: true };
    } catch (error) {
        console.error('Error adding user to paymaster:', error);
        return { success: false, error: error.message };
    }
};

// 메타마스크 사용자를 Paymaster에 등록
const addMetaMaskUserToPaymaster = async (userAddress) => {
    try {
        console.log('[Paymaster][MM] registering →', userAddress);
        const paymaster = new ethers.Contract(PAYMASTER_ADDRESS, global.PAYMASTER_ABI, serverWallet);
        const lower = String(userAddress || '').toLowerCase();
        const now = Date.now();
        const cached = sponsorCache.get(lower);
        if (cached && (now - cached.at) < SPONSOR_TTL_MS) {
            console.log('[Paymaster][MM] skip(addUser) cached OK for', lower);
            return { success: true };
        }

        // 이미 등록 여부
        let isSponsored = false;
        try {
            isSponsored = await paymaster.sponsoredUsers(userAddress);
            console.log('[Paymaster][MM] pre-check sponsoredUsers:', isSponsored);
        } catch (e) {
            console.log('[Paymaster][MM] pre-check failed:', e.message);
        }
        if (isSponsored) {
            sponsorCache.set(lower, { ok: true, at: now });
            console.log('[Paymaster][MM] already sponsored → skip tx');
            return { success: true };
        }
        
        const t0 = Date.now();
        const tx = await paymaster.addSponsoredUser(userAddress);
        const rc = await tx.wait();
        const ms = Date.now() - t0;
        console.log(`[Paymaster][MM] addSponsoredUser done hash=${rc.hash} (${ms}ms)`);
        sponsorCache.set(lower, { ok: true, at: Date.now() });
        return { success: true };
        
    } catch (error) {
        console.error('메타마스크 사용자 Paymaster 등록 실패:', error);
        return { success: false, error: error.message };
    }
};

const depositFundsToPaymaster = async (amount) => {
    try {
        // Paymaster의 receive()가 platformFunds를 증가시키므로 직접 송금 사용
        const tx = await serverWallet.sendTransaction({
            to: PAYMASTER_ADDRESS,
            value: ethers.parseEther(amount)
        });
        await tx.wait();
        return { success: true, hash: tx.hash };
    } catch (error) {
        console.error('Error depositing to paymaster:', error);
        return { success: false, error: error.message };
    }
};

const checkPaymasterStatus = async (accountAddress) => {
    try {
        console.log('=== Paymaster 상태 확인 시작 ===');
        console.log('계정 주소:', accountAddress);
        console.log('Paymaster 주소:', PAYMASTER_ADDRESS);
        
        const paymaster = new ethers.Contract(PAYMASTER_ADDRESS, global.PAYMASTER_ABI, serverWallet);
        console.log('Paymaster 컨트랙트 연결 완료');
        
        console.log('Paymaster platformFunds 확인 중...');
        let platformFunds = await paymaster.getPlatformBalance();
        console.log('Paymaster platformFunds:', platformFunds.toString());
        
        let isSponsored = false;
        try {
            console.log('sponsoredUsers 호출 중...');
            isSponsored = await paymaster.sponsoredUsers(accountAddress);
            console.log('sponsoredUsers 결과:', isSponsored);
        } catch (error) {
            console.log('sponsoredUsers 호출 실패, 기본값 사용:', error.message);
            isSponsored = true; // 기본값으로 true 사용
        }
        
        // MAX_COST는 상수이므로 직접 계산 (0.005 ether)
        const MAX_COST = ethers.parseEther('0.02');
        
        const estimatedGas = 450000; // SmartAccount.execute + mintApprovedArtwork 여유치 포함
        const gasPrice = ethers.parseUnits('20', 'gwei');
        const estimatedCost = BigInt(estimatedGas) * BigInt(gasPrice.toString());
        
        console.log('예상 비용:', estimatedCost.toString());
        console.log('최대 비용:', MAX_COST.toString());
        
        if (platformFunds < estimatedCost) {
            console.log('잔액 부족, 자금 추가 중...');
            const depositAmount = '0.02';
            const dep = await depositFundsToPaymaster(depositAmount);
            if (!dep.success) {
                console.log('자금 추가 실패:', dep.error);
            }
            // 재조회
            platformFunds = await paymaster.getPlatformBalance();
            console.log('충전 후 platformFunds:', platformFunds.toString());
        }
        
        const result = {
            success: true,
            balance: platformFunds.toString(),
            isSponsored: isSponsored,
            estimatedCost: estimatedCost.toString(),
            maxCost: MAX_COST.toString()
        };
        
        console.log('Paymaster 상태 확인 완료:', result);
        return result;
    } catch (error) {
        console.error('Error checking paymaster status:', error);
        return { success: false, error: error.message };
    }
};

// SmartAccount가 MINTER_ROLE을 가지고 있는지 확인하고 없으면 부여
const ensureMinterRole = async (accountAddress) => {
    try {
        const MINTER_ROLE = ethers.keccak256(ethers.toUtf8Bytes('MINTER_ROLE'));
        const hasRole = await artworkNFT.hasRole(MINTER_ROLE, accountAddress);
        if (hasRole) {
            console.log('이미 MINTER_ROLE 보유:', accountAddress);
            return { success: true, changed: false };
        }
        console.log('MINTER_ROLE 부여 중:', accountAddress);
        const tx = await artworkNFT.connect(serverWallet).grantMinter(accountAddress);
        await tx.wait();
        console.log('MINTER_ROLE 부여 완료');
        return { success: true, changed: true };
    } catch (error) {
        console.error('MINTER_ROLE 부여 실패:', error);
        return { success: false, error: error.message };
    }
};

const getNonce = async (accountAddress) => {
    const entryPoint = new ethers.Contract(ENTRYPOINT_ADDRESS, global.ENTRYPOINT_ABI, serverWallet);
    return await entryPoint.getNonce(accountAddress);
};

const encodeMintCallData = async (smartAccountAddress, proposalId, tokenURI, voteCount) => {
    // 1) ArtworkNFT 민팅 데이터 생성 (Smart Account 주소로 민팅)
    const populatedTx = await artworkNFT.mintApprovedArtwork.populateTransaction(
        smartAccountAddress, // artistAddress 대신 smartAccountAddress 사용
        proposalId,
        tokenURI,
        voteCount
    );
    const mintCallData = populatedTx.data;

    // 2) SmartAccount의 execute(to, value, data)로 감싸기
    const smartAccountInterface = new ethers.Interface(global.SMART_ACCOUNT_ABI);
    const wrappedCallData = smartAccountInterface.encodeFunctionData(
        'execute',
        [ARTWORK_NFT_ADDRESS, 0, mintCallData]
    );

    return wrappedCallData;
};

const encodePaymasterData = async () => {
    // Paymaster 주소 + 0으로 채워진 32바이트 (실제 Paymaster 데이터가 없는 경우)
    // 또는 Paymaster 컨트랙트에서 필요한 데이터를 인코딩
    const paymasterAddress = PAYMASTER_ADDRESS;
    const paymasterData = '0x'; // 빈 데이터 (Paymaster가 추가 데이터를 요구하지 않는 경우)
    
    return paymasterAddress + paymasterData.slice(2); // 0x 제거하고 주소와 결합
};

// ===== Marketplace AA helpers =====
const encodeExecute = (to, value, data) => {
    const smartAccountInterface = new ethers.Interface(global.SMART_ACCOUNT_ABI);
    return smartAccountInterface.encodeFunctionData('execute', [to, value, data]);
};

const encodeExecuteBatch = (targets, values, datas) => {
    const smartAccountInterface = new ethers.Interface(global.SMART_ACCOUNT_ABI);
    return smartAccountInterface.encodeFunctionData('executeBatch', [targets, values, datas]);
};



const encodeCancelCallData = async (tokenId) => {
    if (!marketplace) throw new Error('Marketplace not initialized');
    const data = await marketplace.cancel.populateTransaction(tokenId);
    return encodeExecute(MARKETPLACE_ADDRESS, 0, data.data);
};

const getListingPrice = async (tokenId) => {
    const info = await marketplace.listings(tokenId);
    return info.price;
};

const encodeBuyBatchCallData = async (tokenId) => {
    if (!marketplace || !axcToken) throw new Error('Marketplace or AXC not initialized');
    const price = await getListingPrice(tokenId);
    const approveData = await axcToken.approve.populateTransaction(MARKETPLACE_ADDRESS, price);
    const buyData = await marketplace.buy.populateTransaction(tokenId);
    return encodeExecuteBatch(
        [AXC_ADDRESS, MARKETPLACE_ADDRESS],
        [0, 0],
        [approveData.data, buyData.data]
    );
};

const signUserOperation = async (userOp, signature, smartAccountAddress, userType) => {
    try {
        console.log('=== UserOperation 서명 시작 ===');
        console.log('userType:', userType);
        console.log('signature 타입:', typeof signature);
        console.log('signature 존재:', !!signature);
        
        const userOpHash = await getUserOpHash(userOp);
        console.log('UserOp Hash:', userOpHash);

        // Google 사용자: 비밀번호 기반 지갑으로 서명
        if (userType === 'google' && signature && typeof signature.signMessage === 'function') {
            const bytesToSign = ethers.getBytes(userOpHash);
            const signed = await signature.signMessage(bytesToSign);
            return signed;
        }

        // MetaMask 사용자: 서버 지갑으로 임시 서명 (테스트용)
        if (userType === 'metamask') {
            console.log('MetaMask 사용자 - 서버 지갑으로 서명');
            const bytesToSign = ethers.getBytes(userOpHash);
            const signed = await serverWallet.signMessage(bytesToSign);
            console.log('서버 지갑 서명 완료:', signed);
            return signed;
        }

        throw new Error('Missing userOp signature from client');
    } catch (error) {
        console.error('Error accepting user operation signature:', error);
        throw error;
    }
};

const getUserOpHash = async (userOp) => {
    try {
        console.log('getUserOpHash 호출됨');
        console.log('ENTRYPOINT_ADDRESS:', ENTRYPOINT_ADDRESS);
        console.log('global.ENTRYPOINT_ABI 존재:', !!global.ENTRYPOINT_ABI);
        console.log('serverWallet 존재:', !!serverWallet);
        
        if (!global.ENTRYPOINT_ABI) {
            throw new Error('ENTRYPOINT_ABI not initialized');
        }
        
    const entryPoint = new ethers.Contract(ENTRYPOINT_ADDRESS, global.ENTRYPOINT_ABI, serverWallet);
        console.log('entryPoint 컨트랙트 생성됨');
        
        const userOpHash = await entryPoint.getUserOpHash(userOp);
        console.log('UserOpHash 생성됨:', userOpHash);
        return userOpHash;
    } catch (error) {
        console.error('getUserOpHash 오류:', error);
        throw error;
    }
};

// 지연 유틸
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// 일시적 RPC 오류 판별
const isTransientRpcError = (error) => {
    try {
        const msg = String(error && (error.shortMessage || error.message || error.code || ''));
        const body = String(error && error.info && error.info.responseBody || '');
        return (
            msg.includes('Too Many Requests') ||
            msg.includes('rate limit') ||
            msg.includes('missing response') ||
            msg.includes('SERVER_ERROR') ||
            msg.includes('failed to detect network') ||
            body.includes('rate limit') ||
            body.includes('Too Many Requests')
        );
    } catch (_) {
        return false;
    }
};

// 일반 RPC 호출 재시도 래퍼
const rpcCallWithRetry = async (fn, options = {}) => {
    const { maxRetries = 3, baseDelayMs = 300, label = 'rpc' } = options;
    let lastErr;
    for (let attempt = 0; attempt <= maxRetries; attempt++) {
        const tag = `${label} ${attempt + 1}/${maxRetries + 1}`;
        try {
            const r = await fn();
            return r;
        } catch (err) {
            lastErr = err;
            const transient = isTransientRpcError(err) || String(err && err.code).includes('BAD_DATA');
            console.log(`[RPC] 실패 ${tag} transient=${transient} msg=${err && (err.shortMessage || err.message)}`);
            if (attempt < maxRetries && transient) {
                const delay = baseDelayMs * Math.pow(2, attempt);
                console.log(`[RPC] 재시도 대기 ${delay}ms`);
                await sleep(delay);
                continue;
            }
            throw err;
        }
    }
    throw lastErr;
};

// EntryPoint.handleOps 전송 + 대기 with 재시도/타임아웃
const sendHandleOpsWithRetry = async (userOp, options = {}) => {
    const {
        maxRetries = 3,
        baseDelayMs = 600,
        waitTimeoutMs = 45000
    } = options;

    const entryPoint = new ethers.Contract(ENTRYPOINT_ADDRESS, global.ENTRYPOINT_ABI, serverWallet);

    for (let attempt = 0; attempt <= maxRetries; attempt++) {
        const attemptLabel = `${attempt + 1}/${maxRetries + 1}`;
        try {
            console.log(`[handleOps] 전송 시도 ${attemptLabel}`);
            const tx = await entryPoint.handleOps([userOp]);
            console.log(`[handleOps] 전송됨 tx=`, tx.hash);

            const receipt = await Promise.race([
                tx.wait(),
                new Promise((_, reject) => setTimeout(() => reject(new Error('TX_WAIT_TIMEOUT')), waitTimeoutMs))
            ]);

            console.log(`[handleOps] 완료 tx=`, receipt.hash);
            return { receipt, txHash: receipt.hash };
        } catch (err) {
            const transient = isTransientRpcError(err);
            console.log(`[handleOps] 실패(${attemptLabel}) transient=${transient} msg=${err && (err.shortMessage || err.message)}`);
            if (attempt < maxRetries && transient) {
                const delay = baseDelayMs * Math.pow(2, attempt);
                console.log(`[handleOps] 재시도 대기 ${delay}ms`);
                await sleep(delay);
                continue;
            }
            throw err;
        }
    }
};

// MetaMask 사용자를 위한 UserOperation 생성
const createUserOperationForMetaMask = async (artistAddress, proposalId, tokenURI, voteCount) => {
    try {
        console.log('=== MetaMask UserOperation 생성 시작 ===');
        console.log('artistAddress:', artistAddress);
        console.log('proposalId:', proposalId);
        console.log('tokenURI:', tokenURI);
        console.log('voteCount:', voteCount);

        if (!artworkNFT || !smartAccountFactory) {
            console.log('컨트랙트 초기화 실패');
            return { success: false, error: 'Contracts not initialized' };
        }

        // 1. Smart Account 생성
        console.log('1. Smart Account 생성 중...');
        const accountResult = await createGoogleUserAccount(artistAddress);
        if (!accountResult.success) {
            console.log('Smart Account 생성 실패:', accountResult.error);
            return accountResult;
        }
        const smartAccountAddress = accountResult.accountAddress;
        console.log('Smart Account 주소:', smartAccountAddress);

        // 2. Paymaster 상태 확인 및 등록
        console.log('2. Paymaster 상태 확인 중...');
        let paymasterStatus = await checkPaymasterStatus(smartAccountAddress);
        
        if (!paymasterStatus.isSponsored) {
            console.log('Paymaster에 등록 중...');
            const registerResult = await addMetaMaskUserToPaymaster(smartAccountAddress);
            if (!registerResult.success) {
                console.log('Paymaster 등록 실패:', registerResult.error);
                return { success: false, error: 'Paymaster registration failed' };
            }
            paymasterStatus = await checkPaymasterStatus(smartAccountAddress);
        }

        // 3. MINTER_ROLE 보장
        const minterResult = await ensureMinterRole(smartAccountAddress);
        if (!minterResult.success) {
            console.log('MINTER_ROLE 설정 실패:', minterResult.error);
            return { success: false, error: 'Failed to grant MINTER_ROLE to smart account' };
        }

        // 4. Nonce 가져오기
        console.log('4. Nonce 가져오는 중...');
        let nonce = 0;
        try {
            const entryPoint = new ethers.Contract(ENTRYPOINT_ADDRESS, global.ENTRYPOINT_ABI, serverWallet);
            nonce = await entryPoint.getNonce(smartAccountAddress);
            console.log('Nonce:', nonce.toString());
        } catch (error) {
            console.log('Nonce 가져오기 실패, 기본값 사용:', error.message);
            nonce = 0;
        }

        // 5. CallData 인코딩
        console.log('5. CallData 인코딩 중...');
        const callData = await encodeMintCallData(smartAccountAddress, proposalId, tokenURI, voteCount);
        console.log('CallData:', callData);

        // 6. Paymaster 데이터 인코딩
        console.log('6. Paymaster 데이터 인코딩 중...');
        const paymasterAndData = await encodePaymasterData();
        console.log('PaymasterAndData:', paymasterAndData);

        // 7. UserOperation 생성
        console.log('7. UserOperation 생성 중...');
        const userOp = {
            sender: smartAccountAddress,
            nonce: nonce,
            initCode: '0x',
            callData: callData,
            callGasLimit: 450000,
            verificationGasLimit: 120000,
            preverificationGas: 60000,
            maxFeePerGas: ethers.parseUnits('20', 'gwei'),
            maxPriorityFeePerGas: ethers.parseUnits('2', 'gwei'),
            paymasterAndData: paymasterAndData,
            signature: '0x'
        };

        // 8. UserOperation Hash 생성
        console.log('8. UserOperation Hash 생성 중...');
        const userOpHash = await getUserOpHash(userOp);
        console.log('UserOp Hash:', userOpHash);

        console.log('=== MetaMask UserOperation 생성 완료 ===');
        return {
            success: true,
            userOp: userOp,
            userOpHash: userOpHash
        };

    } catch (error) {
        console.error('MetaMask UserOperation 생성 오류:', error);
        return { success: false, error: error.message };
    }
};

const directMintArtwork = async (recipientAddress, proposalId, tokenURI, voteCount) => {
    try {
        console.log('=== 직접 민팅 시작 ===');
        console.log('recipientAddress (to receive NFT):', recipientAddress);
        console.log('proposalId:', proposalId);
        console.log('tokenURI:', tokenURI);
        console.log('voteCount:', voteCount);
        
        if (!artworkNFT) {
            console.log('컨트랙트 초기화 실패');
            return { success: false, error: 'Contract not initialized' };
        }

        console.log('서버 지갑으로 컨트랙트 연결...');
        const contractWithSigner = artworkNFT.connect(serverWallet);
        
        console.log('민팅 트랜잭션 전송 중...');
        const tx = await contractWithSigner.mintApprovedArtwork(
            recipientAddress,
            proposalId,
            tokenURI,
            voteCount || 1
        );
        
        console.log('트랜잭션 해시:', tx.hash);
        console.log('트랜잭션 완료 대기 중...');
        
        const receipt = await tx.wait();
        console.log('트랜잭션 완료!');
        console.log('Gas 사용량:', receipt.gasUsed.toString());
        
        const mintEvent = receipt.logs.find(log => {
            try {
                const parsed = artworkNFT.interface.parseLog(log);
                return parsed.name === 'ArtworkMinted';
            } catch {
                return false;
            }
        });
        
        if (mintEvent) {
            console.log('ArtworkMinted 이벤트 발견:', mintEvent);
            const tokenId = Number(mintEvent.args.tokenId);
            console.log('민팅된 Token ID:', tokenId);
            
            return {
                success: true,
                tokenId,
                transactionHash: receipt.hash,
                gasUsed: receipt.gasUsed.toString()
            };
        } else {
            console.log('ArtworkMinted 이벤트를 찾을 수 없습니다.');
            return {
                success: false,
                error: 'Minting event not found'
            };
        }
        
    } catch (error) {
        console.error('Direct minting error:', error);
        return { success: false, error: error.message };
    }
};

const mintApprovedArtwork = async (artistAddress, proposalId, tokenURI, voteCount, transactionWallet = null, userType = 'google') => {
    try {
        console.log('=== AA 민팅 시작 ===');
        console.log('artistAddress:', artistAddress);
        console.log('proposalId:', proposalId);
        console.log('tokenURI:', tokenURI);
        console.log('voteCount:', voteCount);
        console.log('userType:', userType);
        
        if (!artworkNFT) {
            console.log('컨트랙트 초기화 실패');
            return { success: false, error: 'Contracts not initialized' };
        }

        // 모든 사용자는 Paymaster를 통한 가스비 대납 사용
        console.log('Paymaster를 통한 가스비 대납 민팅 사용');

        // Google 사용자는 Smart Account 사용
        if (!smartAccountFactory) {
            console.log('SmartAccountFactory 초기화 실패');
            return { success: false, error: 'SmartAccountFactory not initialized' };
        }

        // 1. Smart Account 생성 (모든 사용자)
        let smartAccountAddress = artistAddress;
        
        if (userType === 'google') {
            console.log('1. Google 사용자 - Smart Account 생성 중...');
            const accountResult = await createGoogleUserAccount(artistAddress);
            if (!accountResult.success) {
                console.log('Smart Account 생성 실패:', accountResult.error);
                return accountResult;
            }
            smartAccountAddress = accountResult.accountAddress;
            console.log('Smart Account 주소:', smartAccountAddress);
        } else {
            console.log('1. 메타마스크 사용자 - Smart Account 생성 중...');
            // 메타마스크 사용자도 Smart Account 생성
            const accountResult = await createGoogleUserAccount(artistAddress);
            if (!accountResult.success) {
                console.log('Smart Account 생성 실패:', accountResult.error);
                return accountResult;
            }
            smartAccountAddress = accountResult.accountAddress;
            console.log('Smart Account 주소:', smartAccountAddress);
        }
        
        // 2. Paymaster 상태 확인 및 등록
        console.log('2. Paymaster 상태 확인 중...');
        let paymasterStatus = await checkPaymasterStatus(smartAccountAddress);
        
        // 메타마스크 사용자이고 Paymaster에 등록되지 않은 경우 등록
        if (userType === 'metamask' && !paymasterStatus.isSponsored) {
            console.log('메타마스크 사용자를 Paymaster에 등록 중...');
            const registerResult = await addMetaMaskUserToPaymaster(smartAccountAddress);
            if (!registerResult.success) {
                console.log('Paymaster 등록 실패:', registerResult.error);
                return { success: false, error: 'Paymaster registration failed' };
            }
            // 다시 상태 확인
            paymasterStatus = await checkPaymasterStatus(smartAccountAddress);
        }
        
        if (!paymasterStatus.success) {
            console.log('Paymaster 상태 확인 실패:', paymasterStatus.error);
            return { success: false, error: 'Paymaster status check failed' };
        }
        console.log('Paymaster 상태:', paymasterStatus);
        
        // SmartAccount에 MINTER_ROLE 보장
        const minterResult = await ensureMinterRole(smartAccountAddress);
        if (!minterResult.success) {
            console.log('MINTER_ROLE 설정 실패:', minterResult.error);
            return { success: false, error: 'Failed to grant MINTER_ROLE to smart account' };
        }
        
        // 3. Nonce 가져오기
        console.log('3. Nonce 가져오는 중...');
        let nonce = 0;
        try {
            const entryPoint = new ethers.Contract(ENTRYPOINT_ADDRESS, global.ENTRYPOINT_ABI, serverWallet);
            nonce = await entryPoint.getNonce(smartAccountAddress);
            console.log('Nonce:', nonce.toString());
        } catch (error) {
            console.log('Nonce 가져오기 실패, 기본값 사용:', error.message);
            nonce = 0;
        }
        
        // 4. CallData 인코딩
        console.log('4. CallData 인코딩 중...');
        const callData = await encodeMintCallData(smartAccountAddress, proposalId, tokenURI, voteCount);
        console.log('CallData:', callData);
        
        // 5. Paymaster 데이터 인코딩
        console.log('5. Paymaster 데이터 인코딩 중...');
        const paymasterAndData = await encodePaymasterData();
        console.log('PaymasterAndData:', paymasterAndData);
        
        // 6. UserOperation 생성
        console.log('6. UserOperation 생성 중...');
        const userOp = {
            sender: smartAccountAddress,
            nonce: nonce,
            initCode: '0x',
            callData: callData,
            callGasLimit: 450000,
            verificationGasLimit: 120000,
            preverificationGas: 60000,
            maxFeePerGas: ethers.parseUnits('20', 'gwei'),
            maxPriorityFeePerGas: ethers.parseUnits('2', 'gwei'),
            paymasterAndData: paymasterAndData,
            signature: '0x'
        };
        console.log('UserOperation:', userOp);
        
        // 7. UserOperation 서명
        console.log('7. UserOperation 서명 중...');
        let signature = '0x';
        try {
            signature = await signUserOperation(userOp, transactionWallet, artistAddress, userType);
            console.log('서명 완료:', signature);
        } catch (error) {
            console.log('서명 실패:', error.message);
            return { success: false, error: 'Failed to sign user operation' };
        }
        
        userOp.signature = signature;
        
        // 8. EntryPoint로 전송 (재시도/타임아웃 적용)
        console.log('8. EntryPoint로 전송 중...');
        try {
            const { receipt, txHash } = await sendHandleOpsWithRetry(userOp, { maxRetries: 3, baseDelayMs: 600, waitTimeoutMs: 45000 });
            console.log('트랜잭션 완료:', txHash);
            
            // ArtworkMinted 이벤트 파싱 (동일 블록에서 확정)
            let tokenId = null;
            console.log('트랜잭션 로그 개수:', receipt.logs.length);
            
            try {
                const expectedSignature = ethers.id('ArtworkMinted(uint256,address,uint256,string,uint256)');
                // 1) 우선 receipt.logs에서 스캔
                for (let i = 0; i < receipt.logs.length; i++) {
                    const log = receipt.logs[i];
                    if (log.address.toLowerCase() !== ARTWORK_NFT_ADDRESS.toLowerCase()) continue;
                    if (log.topics && log.topics[0] === expectedSignature) {
                        try {
                            const parsed = artworkNFT.interface.parseLog({ topics: log.topics, data: log.data });
                            const args = parsed.args;
                            // proposalId, artist 매칭으로 내 이벤트 확정
                            if (Number(args[2]) === Number(proposalId) && String(args[1]).toLowerCase() === String(smartAccountAddress).toLowerCase()) {
                                tokenId = Number(args[0]);
                                console.log('민팅된 Token ID (receipt logs):', tokenId);
                                break;
                            }
                        } catch {}
                    }
                }

                // 2) receipt에서 못 찾으면 해당 블록만 getLogs로 재확인
                if (tokenId === null) {
                    console.log('receipt에서 이벤트 미발견 → 블록 재조회');
                    const eventTopic = expectedSignature;
                    const artistTopic = ethers.zeroPadValue(ethers.getAddress(smartAccountAddress), 32);
                    const proposalTopic = ethers.zeroPadValue(ethers.toBeHex(proposalId), 32);
                    let logs = [];
                    try {
                        logs = await rpcCallWithRetry(() => provider.getLogs({
                            address: ARTWORK_NFT_ADDRESS,
                            fromBlock: receipt.blockNumber,
                            toBlock: receipt.blockNumber,
                            topics: [eventTopic, null, artistTopic, proposalTopic]
                        }), { label: 'mintBlockLogs(filtered)', baseDelayMs: 300 });
                    } catch (e) {
                        console.log('mintBlockLogs(filtered) 실패:', e && e.message);
                    }

                    // 필터링으로도 없으면 topic0만으로 받아서 파싱
                    if (!logs || logs.length === 0) {
                        try {
                            logs = await rpcCallWithRetry(() => provider.getLogs({
                                address: ARTWORK_NFT_ADDRESS,
                                fromBlock: receipt.blockNumber,
                                toBlock: receipt.blockNumber,
                                topics: [eventTopic]
                            }), { label: 'mintBlockLogs(allTopic0)', baseDelayMs: 300 });
                        } catch (e) {
                            console.log('mintBlockLogs(allTopic0) 실패:', e && e.message);
                        }
                    }

                    const iface = artworkNFT.interface;
                    for (const log of logs || []) {
                        try {
                            const parsed = iface.parseLog({ topics: log.topics, data: log.data });
                            const args = parsed.args;
                            if (Number(args[2]) === Number(proposalId) && String(args[1]).toLowerCase() === String(smartAccountAddress).toLowerCase()) {
                                tokenId = Number(args[0]);
                                console.log('민팅된 Token ID (block logs):', tokenId);
                                break;
                            }
                        } catch {}
                    }
                }
            } catch (error) {
                console.log('이벤트 파싱 실패:', error && error.message);
            }
            
            if (tokenId === null || tokenId === undefined || !Number.isFinite(Number(tokenId))) {
                console.log('민팅 토큰ID 확정 실패 → 온체인 상태로 보강 확인 시작');
                try {
                    // 1) 제안 민팅 여부 확인
                    const minted = await artworkNFT.proposalMinted(proposalId);
                    console.log('proposalMinted(', proposalId, ')=', minted);
                    if (!minted) {
                        return { success: false, error: 'Mint not reflected on-chain' };
                    }
                    // 2) 총 발행량 확인 후 최근 범위에서 해당 proposalId/artist 매칭 탐색
                    const total = Number(await artworkNFT.getTotalSupply());
                    console.log('getTotalSupply:', total);
                    const maxScan = Math.min(total, 200); // 최근 최대 200개 범위 스캔
                    const start = Math.max(total - maxScan, 0);
                    for (let i = total - 1; i >= start; i--) {
                        try {
                            const info = await artworkNFT.getArtworkInfo(i);
                            const propOk = Number(info.proposalId) === Number(proposalId);
                            const artistOk = String(info.artist).toLowerCase() === String(smartAccountAddress).toLowerCase();
                            if (propOk && artistOk) {
                                tokenId = i;
                                console.log('민팅된 Token ID (state scan):', tokenId);
                                break;
                            }
                        } catch (e) {}
                    }
                    if (tokenId === null || tokenId === undefined) {
                        return { success: false, error: 'Mint found but tokenId unresolved' };
                    }
                } catch (e) {
                    console.log('온체인 보강 확인 실패:', e && e.message);
                    return { success: false, error: 'Mint confirmation failed' };
                }
            }
            return {
                success: true,
                tokenId: tokenId,
                transactionHash: receipt.hash,
                gasUsed: receipt.gasUsed.toString()
            };
        } catch (error) {
            console.log('EntryPoint 전송 실패:', error.message);
            throw error;
        }
        
    } catch (error) {
        console.error('AA Minting Error:', error);
        
        // Fallback to direct minting: resolve Smart Account address again and mint to it
        console.log('AA failed, trying direct minting to Smart Account...');
        try {
            const acc = await createGoogleUserAccount(artistAddress);
            if (!acc.success) {
                return acc;
            }
            const fallbackSa = acc.accountAddress;
            return await directMintArtwork(fallbackSa, proposalId, tokenURI, voteCount);
        } catch (e) {
            console.log('Fallback direct mint failed:', e && e.message);
            return { success: false, error: e.message || 'Fallback mint failed' };
        }
    }
};

const checkMintedNFT = async (tokenId) => {
    try {
        if (!artworkNFT) {
            return { success: false, error: 'Contract not initialized' };
        }

        const owner = await artworkNFT.ownerOf(tokenId);
        const tokenURI = await artworkNFT.tokenURI(tokenId);
        
        return {
            success: true,
            tokenId: tokenId,
            owner: owner,
            tokenURI: tokenURI
        };
    } catch (error) {
        console.error('Error checking NFT:', error);
        return { success: false, error: error.message };
    }
};

const sendUserOpFromSmartAccount = async (smartAccountAddress, callData, transactionWallet, userType, gasOverrides = {}) => {
    // Paymaster 상태 확인
    let paymasterStatus = await checkPaymasterStatus(smartAccountAddress);
    if (!paymasterStatus.success) {
        return { success: false, error: 'Paymaster status check failed' };
    }
    // Nonce
    const entryPoint = new ethers.Contract(ENTRYPOINT_ADDRESS, global.ENTRYPOINT_ABI, serverWallet);
    let nonce = await entryPoint.getNonce(smartAccountAddress);
    // UserOp
    const userOp = {
        sender: smartAccountAddress,
        nonce: nonce,
        initCode: '0x',
        callData: callData,
        callGasLimit: gasOverrides.callGasLimit || 450000,
        verificationGasLimit: gasOverrides.verificationGasLimit || 120000,
        preverificationGas: gasOverrides.preverificationGas || 60000,
        maxFeePerGas: ethers.parseUnits('20', 'gwei'),
        maxPriorityFeePerGas: ethers.parseUnits('2', 'gwei'),
        paymasterAndData: await encodePaymasterData(),
        signature: '0x'
    };
    // Sign
    const signature = await signUserOperation(userOp, transactionWallet, smartAccountAddress, userType);
    userOp.signature = signature;
    // Send
    console.log('=== UserOp 전송 시작 ===');
    console.log('Smart Account:', smartAccountAddress);
    console.log('Call Data:', callData);
    
    // Call Data 디코딩하여 어떤 함수가 호출되는지 확인
    try {
        const smartAccountInterface = new ethers.Interface(global.SMART_ACCOUNT_ABI);
        const decoded = smartAccountInterface.parseTransaction({ data: callData });
        console.log('디코딩된 함수:', decoded.name);
        console.log('디코딩된 인자:', decoded.args);
    } catch (error) {
        console.log('Call Data 디코딩 실패:', error.message);
    }
    
    try {
        const { receipt, txHash } = await sendHandleOpsWithRetry(userOp, { maxRetries: 3, baseDelayMs: 600, waitTimeoutMs: 45000 });
        console.log('UserOp 전송 성공, 트랜잭션 해시:', txHash);
        console.log('=== 트랜잭션 완료 ===');
        console.log('트랜잭션 해시:', receipt.hash);
        console.log('Gas 사용량:', receipt.gasUsed.toString());
        console.log('상태:', receipt.status === 1 ? '성공' : '실패');
        console.log('로그 개수:', receipt.logs.length);
        
        // 모든 이벤트 로그 파싱
        console.log('=== 이벤트 로그 상세 분석 ===');
        for (let i = 0; i < receipt.logs.length; i++) {
            const log = receipt.logs[i];
            console.log(`로그 ${i}:`, {
                address: log.address,
                topics: log.topics,
                data: log.data
            });
            
            // SmartAccount 이벤트 파싱
            try {
                const smartAccountInterface = new ethers.Interface([
                    'event Executed(address indexed target, uint value, bytes data)',
                    'event ExecutionFailed(address indexed target, uint value, bytes data, string reason)'
                ]);
                const parsed = smartAccountInterface.parseLog(log);
                console.log(`SmartAccount 이벤트:`, parsed.name, parsed.args);
            } catch (e) {
                // 파싱 실패는 정상 (다른 컨트랙트의 이벤트일 수 있음)
            }
            
            // Marketplace 이벤트 파싱
            try {
                const marketplaceInterface = new ethers.Interface([
                    'event Listed(uint256 indexed tokenId, address indexed seller, uint256 price)',
                    'event ListAttempt(uint256 indexed tokenId, address indexed caller, uint256 price, address owner, bool approved)'
                ]);
                const parsed = marketplaceInterface.parseLog(log);
                console.log(`Marketplace 이벤트:`, parsed.name, parsed.args);
            } catch (e) {
                // 파싱 실패는 정상 (다른 컨트랙트의 이벤트일 수 있음)
            }
        }
        
        if (receipt.status === 0) {
            console.error('트랜잭션 실패!');
            return { success: false, error: 'Transaction failed' };
        }
        
        // listing 트랜잭션 결과 확인 (tokenId는 별도로 확인 필요)
        console.log('=== Listing 트랜잭션 결과 확인 ===');
        console.log('트랜잭션 성공, listing 결과는 별도 API에서 확인 필요');
        
    return { success: true, transactionHash: receipt.hash };
    } catch (error) {
        console.error('UserOp 전송 실패:', error);
        return { success: false, error: error.message };
    }
};

const listOnMarketplace = async (userAddress, tokenId, price, transactionWallet = null, userType = 'google') => {
    console.log('=== Listing 시작 ===');
    console.log('userAddress:', userAddress);
    console.log('tokenId:', tokenId);
    console.log('price:', price);
    
    // create/get smart account
    const acc = await createGoogleUserAccount(userAddress);
    if (!acc.success) return acc;
    const sa = acc.accountAddress;
    console.log('Smart Account:', sa);
    
    // NFT 소유권 미리 확인
    try {
        const owner = await artworkNFT.ownerOf(tokenId);
        console.log('NFT 소유자:', owner);
        console.log('Smart Account와 일치:', owner.toLowerCase() === sa.toLowerCase());
        
        if (owner.toLowerCase() !== sa.toLowerCase()) {
            return { success: false, error: 'NFT is not owned by Smart Account' };
        }
    } catch (error) {
        console.error('NFT 소유권 확인 실패:', error);
        return { success: false, error: 'Failed to verify NFT ownership' };
    }
    
    const priceUnits = ethers.parseUnits(String(price), 6);
    
    // 현재 승인 상태 확인
    const isApproved = await artworkNFT.isApprovedForAll(sa, MARKETPLACE_ADDRESS);
    console.log(`=== 승인 상태 확인 ===`);
    console.log(`Smart Account: ${sa}`);
    console.log(`Marketplace: ${MARKETPLACE_ADDRESS}`);
    console.log(`현재 승인 상태: ${isApproved}`);
    
    let callData;
    
    if (isApproved) {
        console.log(`이미 승인되어 있음 - list만 실행`);
        // 이미 승인되어 있으면 list만 실행
        const listData = await marketplace.list.populateTransaction(tokenId, priceUnits);
        callData = encodeExecute(MARKETPLACE_ADDRESS, 0, listData.data);
    } else {
        console.log(`승인 필요 - setApprovalForAll + list 실행`);
        
        // 먼저 setApprovalForAll만 단독으로 실행해보기
        console.log(`=== setApprovalForAll 단독 실행 테스트 ===`);
        const approveData = await artworkNFT.setApprovalForAll.populateTransaction(MARKETPLACE_ADDRESS, true);
        console.log(`setApprovalForAll call data:`, approveData.data);
        
        const approveCallData = encodeExecute(ARTWORK_NFT_ADDRESS, 0, approveData.data);
        console.log(`setApprovalForAll encodeExecute 결과:`, approveCallData);
        
        // setApprovalForAll만 먼저 실행
        console.log(`setApprovalForAll UserOp 전송 시작...`);
        const approveResult = await sendUserOpFromSmartAccount(sa, approveCallData, transactionWallet, userType);
        console.log(`setApprovalForAll 실행 결과:`, approveResult);
        
        if (!approveResult.success) {
            console.log(`setApprovalForAll 실패:`, approveResult.error);
            return approveResult;
        }
        
        // 승인 상태 다시 확인
        const newApprovalStatus = await artworkNFT.isApprovedForAll(sa, MARKETPLACE_ADDRESS);
        console.log(`승인 후 상태: ${newApprovalStatus}`);
        
        if (!newApprovalStatus) {
            console.log(`setApprovalForAll이 성공했지만 승인 상태가 여전히 false입니다!`);
            return { success: false, error: 'Approval failed despite successful transaction' };
        }
        
        // 승인 후 list 실행
        console.log(`=== list 실행 ===`);
        
        // 모든 조건 완전 검증
        const currentOwner = await artworkNFT.ownerOf(tokenId);
        const finalApprovalStatus = await artworkNFT.isApprovedForAll(sa, MARKETPLACE_ADDRESS);
        
        console.log(`=== list 실행 전 완전 검증 ===`);
        console.log(`tokenId: ${tokenId}`);
        console.log(`price: ${priceUnits.toString()}`);
        console.log(`NFT 소유자: ${currentOwner}`);
        console.log(`Smart Account: ${sa}`);
        console.log(`소유자 일치: ${currentOwner.toLowerCase() === sa.toLowerCase()}`);
        console.log(`승인 상태: ${finalApprovalStatus}`);
        console.log(`Marketplace 주소: ${MARKETPLACE_ADDRESS}`);
        console.log(`ArtworkNFT 주소: ${ARTWORK_NFT_ADDRESS}`);
        
        if (currentOwner.toLowerCase() !== sa.toLowerCase()) {
            return { success: false, error: `NFT owner mismatch: ${currentOwner} vs ${sa}` };
        }
        
        if (!finalApprovalStatus) {
            return { success: false, error: 'NFT not approved for marketplace' };
        }
        
        const listData = await marketplace.list.populateTransaction(tokenId, priceUnits);
        console.log(`list call data: ${listData.data}`);
        callData = encodeExecute(MARKETPLACE_ADDRESS, 0, listData.data);
    }
    
    return await sendUserOpFromSmartAccount(sa, callData, transactionWallet, userType);
};

const cancelListing = async (userAddress, tokenId, transactionWallet = null, userType = 'google') => {
    const acc = await createGoogleUserAccount(userAddress);
    if (!acc.success) return acc;
    const sa = acc.accountAddress;
    const callData = await encodeCancelCallData(tokenId);
    return await sendUserOpFromSmartAccount(sa, callData, transactionWallet, userType);
};

const buyOnMarketplace = async (userAddress, tokenId, transactionWallet = null, userType = 'google') => {
    const acc = await createGoogleUserAccount(userAddress);
    if (!acc.success) return acc;
    const sa = acc.accountAddress;
    const callData = await encodeBuyBatchCallData(tokenId);
    return await sendUserOpFromSmartAccount(sa, callData, transactionWallet, userType);
};

// 환영 토큰 지급 (스마트 계정으로 민팅)
const grantWelcomeAxc = async (userEOA, amount = '100') => {
    try {
        if (!axcToken) return { success: false, error: 'AXC not initialized' };
        const acc = await createGoogleUserAccount(userEOA);
        if (!acc.success) return acc;
        const sa = acc.accountAddress;
        const target = ethers.parseUnits(String(amount), 6);
        const current = await axcToken.balanceOf(sa);
        if (current >= target) {
            return { success: true, account: sa, amount: current.toString(), txHash: null, skipped: true };
        }
        const diff = target - current;
        const tx = await axcToken.connect(serverWallet).mint(sa, diff);
        const rc = await tx.wait();
        return { success: true, account: sa, amount: (current + diff).toString(), txHash: rc.hash };
    } catch (e) {
        console.error('grantWelcomeAxc error:', e);
        return { success: false, error: e.message };
    }
};

// EOA 주소로 직접 환영 토큰 지급 (MetaMask 사용자용)
const grantWelcomeAxcToEOA = async (userEOA, amount = '100') => {
    try {
        if (!axcToken) return { success: false, error: 'AXC not initialized' };
        const target = ethers.parseUnits(String(amount), 6);
        const current = await axcToken.balanceOf(userEOA);
        if (current >= target) {
            return { success: true, account: userEOA, amount: current.toString(), txHash: null, skipped: true };
        }
        const diff = target - current;
        const tx = await axcToken.connect(serverWallet).mint(userEOA, diff);
        const rc = await tx.wait();
        return { success: true, account: userEOA, amount: (current + diff).toString(), txHash: rc.hash };
    } catch (e) {
        console.error('grantWelcomeAxcToEOA error:', e);
        return { success: false, error: e.message };
    }
};

const getOrCreateSmartAccount = async (userEOA) => {
    const acc = await createGoogleUserAccount(userEOA);
    if (!acc.success) return acc;
    return { success: true, smartAccount: acc.accountAddress };
};

// READ-ONLY: Smart Account 주소 예측(필요 시 배포 여부만 확인). 트랜잭션 발생 없음
const getPredictedSmartAccount = async (eoaAddress) => {
    try {
        const artifactsPath = path.join(__dirname, '../../contracts/artifacts/contracts');
        const smartAccountArtifact = JSON.parse(fs.readFileSync(path.join(artifactsPath, 'SmartAccount.sol/SmartAccount.json')));
        const creationCode = smartAccountArtifact.bytecode;
        const constructorArgs = ethers.AbiCoder.defaultAbiCoder().encode(
            ["address", "address"], 
            [eoaAddress, ENTRYPOINT_ADDRESS]
        );
        const initCode = creationCode + constructorArgs.slice(2);
        const initCodeHash = ethers.keccak256(initCode);
        const userSalt = ethers.keccak256(ethers.toUtf8Bytes('google_user_' + eoaAddress));
        const create2Input = ethers.solidityPacked(
            ["bytes1", "address", "bytes32", "bytes32"],
            ["0xff", SMART_ACCOUNT_FACTORY_ADDRESS, userSalt, initCodeHash]
        );
        const predictedAddress = ethers.getAddress("0x" + ethers.keccak256(create2Input).slice(-40));
        const lower = predictedAddress.toLowerCase();
        const now = Date.now();
        let code;
        const cached = readCache.code.get(lower);
        if (cached && now - cached.at < TTL.code) {
            code = cached.data;
        } else {
            if (!inflight.code.has(lower)) {
                inflight.code.set(lower, rpcCallWithRetry(() => provider.getCode(predictedAddress), { label: 'getCode(predicted)' }));
            }
            code = await inflight.code.get(lower);
            inflight.code.delete(lower);
            readCache.code.set(lower, { at: now, data: code });
        }
        return { success: true, smartAccount: predictedAddress, deployed: code !== '0x' };
    } catch (e) {
        console.error('getPredictedSmartAccount error:', e);
        return { success: false, error: e.message };
    }
};

const getAxcBalance = async (address) => {
    if (!axcToken) return { success: false, error: 'AXC not initialized' };
    const now = Date.now();
    const lower = String(address || '').toLowerCase();
    const cached = readCache.axc.get(lower);
    if (cached && now - cached.at < TTL.axc) {
        const bal = cached.data;
        return { success: true, balanceUnits: bal.toString(), balance: Number(ethers.formatUnits(bal, 6)) };
    }
    const bal = await axcToken.balanceOf(address);
    readCache.axc.set(lower, { at: now, data: bal });
    return { success: true, balanceUnits: bal.toString(), balance: Number(ethers.formatUnits(bal, 6)) };
};

// ProposalId -> tokenId(및 artist) 역인덱스 맵 생성 (최근 scanLimit개)
const buildProposalToTokenMap = async (scanLimit = 500) => {
    try {
        if (!artworkNFT) return { success: false, error: 'ArtworkNFT not initialized' };
        const total = Number(await artworkNFT.getTotalSupply());
        const maxScan = Math.min(Math.max(scanLimit, 1), 2000);
        const start = Math.max(total - maxScan, 0);
        const proposalToToken = new Map();
        const tokenToArtist = new Map();
        for (let i = total - 1; i >= start; i--) {
            try {
                const info = await artworkNFT.getArtworkInfo(i);
                const pid = Number(info.proposalId);
                if (!proposalToToken.has(pid)) {
                    proposalToToken.set(pid, i);
                    tokenToArtist.set(i, String(info.artist));
                }
            } catch (e) {}
        }
        return { success: true, total, start, end: total - 1, proposalToToken, tokenToArtist };
    } catch (e) {
        console.error('buildProposalToTokenMap error:', e);
        return { success: false, error: e.message };
    }
};

const getListing = async (tokenId) => {
    if (!marketplace) return { success: false, error: 'Marketplace not initialized' };
    try {
        const now = Date.now();
        const cached = readCache.listing.get(tokenId);
        if (cached && now - cached.at < TTL.listing) {
            return { success: true, listing: cached.data };
        }
    const l = await marketplace.listings(tokenId);
        const data = { seller: l.seller, price: l.price.toString(), active: l.active };
        readCache.listing.set(tokenId, { at: now, data });
        return { success: true, listing: data };
    } catch (e) {
        console.error(`getListing error for token ${tokenId}:`, e);
        return { success: false, error: e.message };
    }
};

const getNFTOwner = async (tokenId) => {
    if (!artworkNFT) return { success: false, error: 'ArtworkNFT not initialized' };
    try {
        const now = Date.now();
        const cached = readCache.owner.get(tokenId);
        if (cached && now - cached.at < TTL.owner) {
            return { success: true, owner: cached.data };
        }
        const owner = await artworkNFT.ownerOf(tokenId);
        readCache.owner.set(tokenId, { at: now, data: owner });
        return { success: true, owner };
    } catch (e) {
        console.error(`getNFTOwner error for token ${tokenId}:`, e);
        return { success: false, error: e.message };
    }
};

const getEthBalance = async (address) => {
    const bal = await provider.getBalance(address);
    return { success: true, balanceWei: bal.toString(), balance: Number(ethers.formatEther(bal)) };
};

// 모든 활성 리스팅 가져오기
const getAllListings = async () => {
    if (!marketplace) return { success: false, error: 'Marketplace not initialized' };
    try {
        // 캐시 사용
        if (__listingsCache.data && Date.now() - __listingsCache.updatedAt < LISTINGS_TTL_MS) {
            console.log('=== 모든 리스팅 조회 (캐시 사용) ===');
            return { success: true, listings: __listingsCache.data };
        }

        console.log('=== 모든 리스팅 조회 시작 ===');

        // DB에서 실제 민팅된 token_id 목록만 조회하여 스캔 범위 축소
        const minted = await db.Artwork.findAll({
            where: { status: 'minted' },
            attributes: ['token_id'],
            order: [['updatedAt', 'DESC']],
            limit: 300
        });
        const tokenIds = minted
            .map(r => Number(r.token_id))
            .filter(tk => Number.isFinite(tk));

        const uniqueTokenIds = Array.from(new Set(tokenIds));
        console.log(`민팅된 토큰 후보 ${uniqueTokenIds.length}개만 검사합니다.`);

        const activeListings = [];
        for (const tk of uniqueTokenIds) {
            try {
                const listing = await marketplace.listings(tk);
                if (listing.active) {
                    activeListings.push({
                        tokenId: tk,
                        seller: listing.seller,
                        price: listing.price.toString(),
                        priceFormatted: Number(ethers.formatUnits(listing.price, 6)),
                        active: true
                    });
                }
            } catch {}
        }

        console.log(`활성 리스팅 ${activeListings.length}개 발견`);

        // 캐시 갱신
        __listingsCache = { data: activeListings, updatedAt: Date.now() };

        return { success: true, listings: activeListings };
    } catch (e) {
        console.error('getAllListings error:', e);
        return { success: false, error: e.message };
    }
};

// Smart Account 주소를 직접 사용하는 리스팅 함수
const listOnMarketplaceWithSmartAccount = async (smartAccountAddress, tokenId, price, transactionWallet = null, userType = 'google') => {
    console.log('=== Smart Account로 직접 Listing 시작 ===');
    console.log('smartAccountAddress:', smartAccountAddress);
    console.log('tokenId:', tokenId);
    console.log('price:', price);
    
    const sa = smartAccountAddress;
    
    // NFT 소유권 미리 확인
    try {
        const owner = await artworkNFT.ownerOf(tokenId);
        console.log('NFT 소유자:', owner);
        console.log('Smart Account와 일치:', owner.toLowerCase() === sa.toLowerCase());
        
        if (owner.toLowerCase() !== sa.toLowerCase()) {
            return { success: false, error: 'NFT is not owned by Smart Account' };
        }
    } catch (error) {
        console.error('NFT 소유권 확인 실패:', error);
        return { success: false, error: 'Failed to verify NFT ownership' };
    }
    
    const priceUnits = ethers.parseUnits(String(price), 6);
    
    // 현재 승인 상태 확인
    const isApproved = await artworkNFT.isApprovedForAll(sa, MARKETPLACE_ADDRESS);
    console.log(`=== 승인 상태 확인 ===`);
    console.log(`Smart Account: ${sa}`);
    console.log(`Marketplace: ${MARKETPLACE_ADDRESS}`);
    console.log(`현재 승인 상태: ${isApproved}`);
    
    let callData;
    
    if (isApproved) {
        console.log(`이미 승인되어 있음 - list만 실행`);
        // 이미 승인되어 있으면 list만 실행
        const listData = await marketplace.list.populateTransaction(tokenId, priceUnits);
        callData = encodeExecute(MARKETPLACE_ADDRESS, 0, listData.data);
    } else {
        console.log(`승인 필요 - setApprovalForAll + list 실행`);
        // 승인이 필요하면 setApprovalForAll + list 실행
        // Smart Account가 execute를 통해 NFT 컨트랙트의 setApprovalForAll을 호출해야 함
        const smartAccountAbi = global.SMART_ACCOUNT_ABI;
        const smartAccountContract = new ethers.Contract(smartAccountAddress, smartAccountAbi, serverWallet);
        const approveData = await artworkNFT.setApprovalForAll.populateTransaction(MARKETPLACE_ADDRESS, true);
        const approveCallData = await smartAccountContract.execute.populateTransaction(ARTWORK_NFT_ADDRESS, 0, approveData.data);
        console.log(`setApprovalForAll execute 결과:`, approveCallData.data);
        
        const listData = await marketplace.list.populateTransaction(tokenId, priceUnits);
        const listCallData = await smartAccountContract.execute.populateTransaction(MARKETPLACE_ADDRESS, 0, listData.data);
        console.log(`list execute 결과:`, listCallData.data);
        
        // 두 개의 호출을 순차적으로 실행
        // 먼저 setApprovalForAll 실행
        const approveResult = await sendUserOpFromSmartAccount(sa, approveCallData.data, transactionWallet, userType);
        console.log(`setApprovalForAll 실행 결과:`, approveResult);
        
        if (approveResult.success) {
            // 승인 성공 후 list 실행
            callData = listCallData.data;
        } else {
            throw new Error(`setApprovalForAll 실패: ${approveResult.error}`);
        }
    }
    
    console.log(`최종 callData: ${callData}`);
    
    const result = await sendUserOpFromSmartAccount(sa, callData, transactionWallet, userType);
    return result;
};

// NFT 구매
const buyNFT = async (buyerAddress, tokenId, transactionWallet = null, userType = 'google') => {
    try {
        console.log('=== NFT 구매 시작 ===');
        console.log('buyerAddress:', buyerAddress);
        console.log('tokenId:', tokenId);
        
        // create/get smart account
        const acc = await createGoogleUserAccount(buyerAddress);
        if (!acc.success) return acc;
        const sa = acc.accountAddress;
        console.log('Smart Account:', sa);
        
        // 리스팅 정보 확인
        const listing = await marketplace.listings(tokenId);
        if (!listing.active) {
            return { success: false, error: 'Listing is not active' };
        }
        
        console.log('리스팅 정보:', {
            seller: listing.seller,
            price: listing.price.toString(),
            active: listing.active
        });
        
        // 가격을 AXC 단위로 변환
        const priceUnits = listing.price;
        console.log('구매 가격 (AXC units):', priceUnits.toString());
        
        // Smart Account의 AXC 잔액 확인
        const axcBalance = await axcToken.balanceOf(sa);
        console.log('Smart Account AXC 잔액:', ethers.formatUnits(axcBalance, 6));
        
        if (axcBalance < priceUnits) {
            return { success: false, error: 'Insufficient AXC balance' };
        }
        
        // Marketplace에 AXC 사용 권한 부여
        const allowance = await axcToken.allowance(sa, MARKETPLACE_ADDRESS);
        console.log('현재 AXC 승인량:', ethers.formatUnits(allowance, 6));
        
        if (allowance < priceUnits) {
            console.log('AXC 승인 필요 - setApprovalForAll 실행');
            const approveData = await axcToken.approve.populateTransaction(MARKETPLACE_ADDRESS, priceUnits);
            const approveCallData = encodeExecute(AXC_ADDRESS, 0, approveData.data);
            
            const approveResult = await sendUserOpFromSmartAccount(sa, approveCallData, transactionWallet, userType);
            if (!approveResult.success) {
                return { success: false, error: 'AXC approval failed: ' + approveResult.error };
            }
            console.log('AXC 승인 완료');
        }
        
        // NFT 구매 실행
        console.log('=== NFT 구매 실행 ===');
        const buyData = await marketplace.buy.populateTransaction(tokenId);
        const buyCallData = encodeExecute(MARKETPLACE_ADDRESS, 0, buyData.data);
        
        const buyResult = await sendUserOpFromSmartAccount(sa, buyCallData, transactionWallet, userType);
        if (!buyResult.success) {
            return { success: false, error: 'Buy failed: ' + buyResult.error };
        }
        
        console.log('NFT 구매 완료!');
        return { success: true, transactionHash: buyResult.transactionHash };
    } catch (e) {
        console.error('buyNFT error:', e);
        return { success: false, error: e.message };
    }
};

// UserOperation 생성 (민팅용)
const createUserOperationForMinting = async (proposalId, artistWalletAddress, title, description, imageUri) => {
    try {
        console.log('=== UserOperation 생성 시작 (민팅용) ===');
        console.log('proposalId:', proposalId);
        console.log('artistWalletAddress:', artistWalletAddress);
        console.log('title:', title);
        console.log('description:', description);
        console.log('imageUri:', imageUri);
        console.log('artworkNFT 변수 상태:', artworkNFT ? '초기화됨' : '초기화되지 않음');

        // Smart Account 생성/조회
        const accountResult = await createGoogleUserAccount(artistWalletAddress);
        if (!accountResult.success) {
            return { success: false, error: 'Smart Account 생성 실패: ' + accountResult.error };
        }

        const smartAccountAddress = accountResult.accountAddress;
        console.log('Smart Account 주소:', smartAccountAddress);

        // artworkNFT 컨트랙트 확인
        if (!artworkNFT) {
            console.error('artworkNFT 컨트랙트가 초기화되지 않음');
            return { success: false, error: 'ArtworkNFT contract not initialized' };
        }

        // NFT 민팅을 위한 callData 생성
        console.log('NFT 민팅 callData 생성 시작');
        const mintData = await artworkNFT.mintApprovedArtwork.populateTransaction(
            smartAccountAddress,
            proposalId,
            imageUri, // tokenURI로 사용
            10 // voteCount (임시값)
        );

        const callData = encodeExecute(ARTWORK_NFT_ADDRESS, 0, mintData.data);
        console.log('민팅 callData 생성 완료');

        // UserOperation 생성
        const userOp = {
            sender: smartAccountAddress,
            nonce: await getNonce(smartAccountAddress),
            initCode: '0x',
            callData: callData,
            callGasLimit: ethers.parseUnits('500000', 'wei'),
            verificationGasLimit: ethers.parseUnits('500000', 'wei'),
            preverificationGas: ethers.parseUnits('50000', 'wei'),
            maxFeePerGas: ethers.parseUnits('20', 'gwei'),
            maxPriorityFeePerGas: ethers.parseUnits('2', 'gwei'),
            paymasterAndData: PAYMASTER_ADDRESS + '00',
            signature: '0x'
        };

        // UserOperation Hash 계산
        const userOpHash = await getUserOpHash(userOp);
        console.log('UserOperation Hash:', userOpHash);

        // BigInt 값들을 문자열로 변환
        const serializedUserOp = {
            sender: userOp.sender,
            nonce: userOp.nonce.toString(),
            initCode: userOp.initCode,
            callData: userOp.callData,
            callGasLimit: userOp.callGasLimit.toString(),
            verificationGasLimit: userOp.verificationGasLimit.toString(),
            preverificationGas: userOp.preverificationGas.toString(),
            maxFeePerGas: userOp.maxFeePerGas.toString(),
            maxPriorityFeePerGas: userOp.maxPriorityFeePerGas.toString(),
            paymasterAndData: userOp.paymasterAndData,
            signature: userOp.signature
        };

        return {
            success: true,
            userOp: serializedUserOp,
            userOpHash: userOpHash
        };

    } catch (error) {
        console.error('createUserOperationForMinting error:', error);
        return { success: false, error: error.message };
    }
};

const getListingHistory = async (tokenId) => {
    if (!marketplace) return { success: false, error: 'Marketplace not initialized' };
    
    // TTL 캐시 체크
    try {
        const cacheKey = String(tokenId);
        const now = Date.now();
        const cached = listingHistoryCache.get(cacheKey);
        if (cached && (now - cached.at) < LISTING_HISTORY_TTL_MS) {
            console.log(`[History] cache hit token=${tokenId} size=${cached.data?.length || 0}`);
            return { success: true, history: cached.data };
        }
    } catch {}

    try {
        const key = String(tokenId);
        if (inflight.history.has(key)) {
            console.log(`[History] inflight join token=${tokenId}`);
            return await inflight.history.get(key);
        }
        inflight.history.set(key, (async () => {
        const latestBlock = await rpcCallWithRetry(() => provider.getBlockNumber(), { label: 'getBlockNumber' });
        const fallbackFrom = Math.max(latestBlock - 200000, 0); // ~200k blocks fallback
        const envBlock = Number(process.env.MARKETPLACE_DEPLOY_BLOCK || 0);
        const fromBlock = Number.isFinite(envBlock) && envBlock > 0 ? envBlock : fallbackFrom;
        const iface = new ethers.Interface(global.MARKETPLACE_ABI);
        const tokenTopic = ethers.zeroPadValue(ethers.toBeHex(tokenId), 32);

        console.log(`[History] token=${tokenId} fromBlock=${fromBlock} latest=${latestBlock}`);

        const listedTopic = ethers.id('Listed(uint256,address,uint256)');
        const canceledTopic = ethers.id('Canceled(uint256,address)');
        const boughtTopic = ethers.id('Bought(uint256,address,address,uint256,uint256)');

        const filters = [
            { topic0: listedTopic, type: 'LISTED' },
            { topic0: canceledTopic, type: 'CANCELED' },
            { topic0: boughtTopic, type: 'BOUGHT' },
        ];

        const allLogs = [];
        for (const f of filters) {
            try {
                const logs = await rpcCallWithRetry(() => provider.getLogs({
                    address: MARKETPLACE_ADDRESS,
                    topics: [f.topic0, tokenTopic],
                    fromBlock,
                    toBlock: 'latest'
                }), { label: `getLogs(${f.type})`, baseDelayMs: 300 });
                console.log(`[History] ${f.type} logs:`, logs.length);
                for (const log of logs) {
                    try {
                        const parsed = iface.parseLog({ topics: log.topics, data: log.data });
                        const args = parsed.args;
                        if (f.type === 'LISTED') {
                            allLogs.push({
                                type: 'LISTED',
                                tokenId: Number(args[0]),
                                seller: String(args[1]),
                                priceUnits: args[2].toString(),
                                txHash: log.transactionHash,
                                blockNumber: log.blockNumber
                            });
                        } else if (f.type === 'CANCELED') {
                            allLogs.push({
                                type: 'CANCELED',
                                tokenId: Number(args[0]),
                                seller: String(args[1]),
                                priceUnits: null,
                                txHash: log.transactionHash,
                                blockNumber: log.blockNumber
                            });
                        } else if (f.type === 'BOUGHT') {
                            allLogs.push({
                                type: 'BOUGHT',
                                tokenId: Number(args[0]),
                                buyer: String(args[1]),
                                seller: String(args[2]),
                                priceUnits: args[3].toString(),
                                txHash: log.transactionHash,
                                blockNumber: log.blockNumber
                            });
                        }
                    } catch (e) {
                        console.error('parseLog failed:', e);
                    }
                }
            } catch (scanErr) {
                console.error('getLogs failed:', scanErr);
            }
        }

        // Attach timestamps
        const blockNums = Array.from(new Set(allLogs.map(l => l.blockNumber)));
        const blockMap = new Map();
        await Promise.all(blockNums.map(async (bn) => {
            try {
                const b = await rpcCallWithRetry(() => provider.getBlock(bn), { label: `getBlock(${bn})`, baseDelayMs: 300 });
                blockMap.set(bn, b);
            } catch (e) {
                console.log('getBlock 재시도 후 실패:', e && e.message);
            }
        }));
        for (const l of allLogs) {
            const b = blockMap.get(l.blockNumber);
            l.timestamp = b ? (b.timestamp * 1000) : null;
        }

        allLogs.sort((a, b) => a.blockNumber - b.blockNumber);

        // 캐시 저장 (성공/부분성공일 때만)
        try {
            const cacheKey = String(tokenId);
            listingHistoryCache.set(cacheKey, { at: Date.now(), data: allLogs });
            console.log(`[History] cache set token=${tokenId} size=${allLogs.length}`);
        } catch {}

        return { success: true, history: allLogs };
        })());
        const res = await inflight.history.get(key);
        inflight.history.delete(key);
        return res;
    } catch (e) {
        console.error('getListingHistory error:', e);
        // 레이트 리밋 등 실패 시 캐시 저장하지 않고 빈 결과 반환
        return { success: true, history: [] };
    }
};

module.exports = {
    initialize,
    createGoogleUserAccount,
    mintApprovedArtwork,
    checkPaymasterStatus,
    createUserOperationForMetaMask,
    depositFundsToPaymaster,
    directMintArtwork,
    checkMintedNFT,
    listOnMarketplace,
    cancelListing,
    buyOnMarketplace,
    grantWelcomeAxc,
    grantWelcomeAxcToEOA,
    getOrCreateSmartAccount,
    getPredictedSmartAccount,
    getAxcBalance,
    getListing,
    getNFTOwner,
    getEthBalance,
    getAllListings,
    buyNFT,
    createUserOperationForMinting,
    listOnMarketplaceWithSmartAccount,
    getListingHistory,
    buildProposalToTokenMap,
    axcToken: () => axcToken,
    marketplace: () => marketplace,
    artworkNFT: () => artworkNFT,
    smartAccountFactory: () => smartAccountFactory,
    provider: () => provider,
    serverWallet: () => serverWallet
};
