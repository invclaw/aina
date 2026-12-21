import { BinaryReader } from "@bufbuild/protobuf/wire";
import { TaskDetails } from "../gen/steps";

export interface ErrorDetails {
  message: string;
  detail: string;
  stackTrace: string;
  id?: string;
}

export function decodeErrorDetails(input: Uint8Array): ErrorDetails {
  const r = new BinaryReader(input);
  const out: ErrorDetails = { message: "", detail: "", stackTrace: "" };
  while (r.pos < r.len) {
    const tag = r.uint32();
    switch (tag >>> 3) {
      case 1:
        out.message = r.string();
        break;
      case 2:
        out.detail = r.string();
        break;
      case 3:
        out.stackTrace = r.string();
        break;
      case 6:
        out.id = r.string();
        break;
      default:
        r.skip(tag & 7);
    }
  }
  return out;
}

export function decodeErrorMessageStep(input: Uint8Array): ErrorDetails | null {
  const inner = readLengthDelimited(input, 24);
  if (!inner) return null;
  const details = readLengthDelimited(inner, 3);
  return details ? decodeErrorDetails(details) : null;
}

function readLengthDelimited(
  input: Uint8Array,
  field: number,
): Uint8Array | null {
  const r = new BinaryReader(input);
  while (r.pos < r.len) {
    const tag = r.uint32();
    if (tag >>> 3 === field && (tag & 7) === 2) return r.bytes();
    r.skip(tag & 7);
  }
  return null;
}

export interface PermissionInfo {
  kind: string;
  value: string;
  decision: number;
}

export function decodePermissions(input: Uint8Array): PermissionInfo | null {
  const r = new BinaryReader(input);
  let entry: Uint8Array | null = null;
  while (r.pos < r.len) {
    const tag = r.uint32();
    if (tag >>> 3 === 2 && (tag & 7) === 2) {
      entry = r.bytes();
    } else {
      r.skip(tag & 7);
    }
  }
  if (!entry) return null;

  const er = new BinaryReader(entry);
  let target: Uint8Array | null = null;
  let decision = 0;
  while (er.pos < er.len) {
    const tag = er.uint32();
    const field = tag >>> 3;
    if (field === 1 && (tag & 7) === 2) {
      target = er.bytes();
    } else if (field === 2 && (tag & 7) === 0) {
      decision = Number(er.int64());
    } else {
      er.skip(tag & 7);
    }
  }

  const out: PermissionInfo = { kind: "", value: "", decision };
  if (target) {
    const tr = new BinaryReader(target);
    while (tr.pos < tr.len) {
      const tag = tr.uint32();
      const field = tag >>> 3;
      if (field === 1 && (tag & 7) === 2) {
        out.kind = tr.string();
      } else if (field === 2 && (tag & 7) === 2) {
        out.value = tr.string();
      } else {
        tr.skip(tag & 7);
      }
    }
  }
  return out;
}

export function decodeTaskDetails(input: Uint8Array): TaskDetails {
  return TaskDetails.decode(input);
}

export function decodeToolOutput(input: Uint8Array): string | null {
  if (!input || input.length === 0) return null;
  try {
    const r = new BinaryReader(input);
    while (r.pos < r.len) {
      const tag = r.uint32();
      if (tag >>> 3 === 140 && (tag & 7) === 2) {
        const f140 = r.bytes();
        const f140Reader = new BinaryReader(f140);
        while (f140Reader.pos < f140Reader.len) {
          const sTag = f140Reader.uint32();
          if (sTag >>> 3 === 2 && (sTag & 7) === 2) {
            const t2 = f140Reader.bytes();
            const t2Reader = new BinaryReader(t2);
            while (t2Reader.pos < t2Reader.len) {
              const oTag = t2Reader.uint32();
              if (oTag >>> 3 === 1 && (oTag & 7) === 2) {
                return t2Reader.string();
              }
              t2Reader.skip(oTag & 7);
            }
          } else {
            f140Reader.skip(sTag & 7);
          }
        }
      } else {
        r.skip(tag & 7);
      }
    }
  } catch {
    return null;
  }
  return null;
}

export type { TaskDetails };
