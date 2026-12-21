import * as encoding from 'lib0/encoding';
import * as decoding from 'lib0/decoding';
import * as sync from 'y-protocols/sync';
import type * as Y from 'yjs';

export const SYNC = 0;
export const AWARENESS = 1;
export const SUBMIT = 2;
export const SUBMIT_PART = 3;
export const syncStep1 = (doc: Y.Doc) => frame(SYNC, (out) => sync.writeSyncStep1(out, doc));
export const syncStep2 = (doc: Y.Doc, vector: Uint8Array) => frame(SYNC, (out) => sync.writeSyncStep2(out, doc, vector));
export const updateFrame = (update: Uint8Array) => frame(SYNC, (out) => sync.writeUpdate(out, update));
export const awarenessFrame = (bytes: Uint8Array) => frame(AWARENESS, (out) => encoding.writeVarUint8Array(out, bytes));
export const submission = (seq: number, update: Uint8Array) => frame(SUBMIT, (out) => {
  encoding.writeVarUint(out, seq);
  encoding.writeVarUint8Array(out, update);
});

export const submissionPart = (seq: number, index: number, last: boolean, update: Uint8Array) => frame(SUBMIT_PART, (out) => {
  encoding.writeVarUint(out, seq);
  encoding.writeVarUint(out, index);
  encoding.writeVarUint(out, last ? 1 : 0);
  encoding.writeVarUint8Array(out, update);
});

function frame(tag: number, payload: (out: encoding.Encoder) => void) {
  const out = encoding.createEncoder();
  encoding.writeVarUint(out, tag);
  payload(out);
  return encoding.toUint8Array(out);
}

export function decodeFrame(bytes: Uint8Array) {
  const input = decoding.createDecoder(bytes);
  const tag = decoding.readVarUint(input);
  const flags = tag === SYNC || tag === SUBMIT || tag === SUBMIT_PART ? decoding.readVarUint(input) : 0;
  const part = tag === SUBMIT_PART ? { index: decoding.readVarUint(input), last: decoding.readVarUint(input) } : undefined;
  const payload = decoding.readVarUint8Array(input);
  if (![SYNC, AWARENESS, SUBMIT, SUBMIT_PART].includes(tag) || decoding.hasContent(input) || (part && part.last > 1)) throw new Error('Invalid frame.');
  return part ? { tag, flags, payload, part } : { tag, flags, payload };
}
