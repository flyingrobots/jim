import { Failure } from './qualification-contract.ts';
import type { CommandProof, Findings } from './qualification-contract.ts';
import { count } from './timing.ts';
import type { TimedEvent } from './timing.ts';

export const Key = Object.freeze({
  Left: 'h', Right: 'l', Toggle: '~', Delete: 'x', Eof: 'G', PageBack: '\u0002', PageForward: '\u0006',
});
export const CursorAnchor = Object.freeze({
  Midpoint: 'midpoint', Start: 'start', SecondBlockSeam: 'second-block-seam', Tail: 'tail',
});
export type Anchor = typeof CursorAnchor[keyof typeof CursorAnchor];

export interface ExpectedInput {
  input: string;
  entryFrames: number;
}

export interface ProofCount {
  inputKeys: number;
  inputBytes: number;
  entryFrames: number;
  ticks: number;
  invocations: number;
  invocationBytes: number;
}

export function proofTotal(commands: readonly CommandProof[]) {
  const sum: ProofCount = { inputKeys: 0, inputBytes: 0, entryFrames: 0, ticks: 0, invocations: 0, invocationBytes: 0 };
  for (const command of commands) {
    // The caller records missing observations as failures. Only sum observed proofs.
    if (!command) continue;
    sum.inputKeys += command.inputKeys;
    sum.inputBytes += command.inputBytes;
    sum.entryFrames += command.entryFrames;
    sum.ticks += command.ticks;
    sum.invocations += command.invocations;
    sum.invocationBytes += command.invocationBytes;
  }
  return sum;
}

export function checkInput(findings: Findings, proof: CommandProof, row: TimedEvent, expected: ExpectedInput) {
  findings.require(proof.row === row.ordinal && proof.input === expected.input && proof.inputKeys === expected.input.length
    && proof.inputBytes === expected.input.length && proof.entryFrames === expected.entryFrames, Failure.Proof);
}

export function checkAccepted(findings: Findings, proof: CommandProof, receipts: Set<string>) {
  const { receipt } = proof;
  findings.require(proof.ticks === 1 && proof.invocations === 1 && count(proof.invocationBytes) && proof.invocationBytes > 0
    && typeof receipt === 'string' && receipt.trim().length > 0 && !receipts.has(receipt)
    && proof.obstruction === null, Failure.Proof);
  if (receipt) receipts.add(receipt);
}
