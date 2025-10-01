const { ethers } = require("hardhat");

async function main() {
    const provider = ethers.provider;
    const blockNumber = await provider.getBlockNumber();
    console.log(`현재 블록 번호: ${blockNumber}`);
}

main()
    .then(() => process.exit(0))
    .catch((error) => {
        console.error(error);
        process.exit(1);
    });

