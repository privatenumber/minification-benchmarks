import assert from 'node:assert/strict';
import type * as ethers from 'ethers';
import { defineTest } from '../../utils/define-test.ts';

export default defineTest<typeof ethers>({
	run: async ({
		Interface,
		Wallet,
		verifyMessage,
		keccak256,
		toUtf8Bytes,
		parseUnits,
		formatUnits,
		getAddress,
	}) => {
		const amount = parseUnits('12.345', 18);
		assert.equal(amount, 12_345_000_000_000_000_000n);
		assert.equal(formatUnits(amount, 18), '12.345');

		const contractInterface = new Interface([
			'function transfer(address to, uint256 value) returns (bool)',
		]);
		const recipient = getAddress('0x000000000000000000000000000000000000dead');
		const encoded = contractInterface.encodeFunctionData('transfer', [recipient, amount]);
		const decoded = contractInterface.decodeFunctionData('transfer', encoded);
		assert.equal(decoded[0], recipient);
		assert.equal(decoded[1], amount);

		assert.equal(
			keccak256(toUtf8Bytes('')),
			'0xc5d2460186f7233c927e7db2dcc703c0e500b653ca82273b7bfad8045d85a470',
		);
		assert.equal(
			keccak256(toUtf8Bytes('minification-benchmarks')),
			'0xd56e1b01e1210b462b2da494a64020679d024faf3295eaa1df96955a73bac99b',
		);

		const wallet = new Wallet('0x0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef');
		const signature = await wallet.signMessage('hello esm');
		assert.equal(verifyMessage('hello esm', signature), wallet.address);
	},
});
