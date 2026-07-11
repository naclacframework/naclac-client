import {
  getU8Codec,
  getU16Codec,
  getU32Codec,
  getU64Codec,
  getU128Codec,
  getI8Codec,
  getI16Codec,
  getI32Codec,
  getI64Codec,
  getI128Codec,
  getF32Codec,
  getF64Codec,
  getBooleanCodec,
  getUtf8Codec,
  getBytesCodec,
  addCodecSizePrefix,
  getArrayCodec,
  getOptionCodec,
} from "@solana/codecs";
// getAddressCodec lives in @solana/addresses, re-exported cleanly by @solana/kit
import { getAddressCodec } from "@solana/kit";

/** A minimal interface for any codec from @solana/codecs / @solana/kit. */
export interface NaclacCodec {
  encode: (value: unknown) => Uint8Array | Readonly<Uint8Array> | (Uint8Array & Readonly<Uint8Array>);
  decode: (bytes: Uint8Array | Readonly<Uint8Array> | (Uint8Array & Readonly<Uint8Array>)) => unknown;
  read: (bytes: Uint8Array | Readonly<Uint8Array> | (Uint8Array & Readonly<Uint8Array>), offset: number) => [unknown, number];
}

/**
 * Maps an IDL type string (as emitted by build.rs) to its corresponding
 * @solana/codecs codec. Throws a descriptive error for unmapped types.
 *
 * Supported primitives: u8, u16, u32, u64, u128, i8, i16, i32, i64, i128,
 *                       f32, f64, bool, string, publicKey, bytes
 */
function getPrimitiveLayout(typeStr: string): { size: number; alignment: number } {
  switch (typeStr) {
    case "u8":
    case "i8":
    case "bool":
      return { size: 1, alignment: 1 };
    case "u16":
    case "i16":
      return { size: 2, alignment: 2 };
    case "u32":
    case "i32":
    case "f32":
      return { size: 4, alignment: 4 };
    case "u64":
    case "i64":
    case "f64":
      return { size: 8, alignment: 8 };
    case "u128":
    case "i128":
      return { size: 16, alignment: 8 }; // On SBF/BPF target, alignment of u128 is 8 bytes
    case "publicKey":
      return { size: 32, alignment: 1 }; // Pubkey wraps [u8; 32], alignment is 1
    case "string":
    case "String":
      throw new Error("Dynamic types like string are not supported in instruction_args / Pod structs.");
    case "bytes":
      throw new Error("Dynamic bytes are not supported in instruction_args / Pod structs.");
    default:
      throw new Error(`Unknown primitive type for struct layout: ${typeStr}`);
  }
}

function getTypeLayout(type: any, definedTypes?: readonly any[]): { size: number; alignment: number } {
  if (typeof type === "string") {
    return getPrimitiveLayout(type);
  }
  if (typeof type === "object" && type !== null) {
    if ("array" in type) {
      const [innerType, count] = type.array;
      const innerLayout = getTypeLayout(innerType, definedTypes);
      return { size: innerLayout.size * count, alignment: innerLayout.alignment };
    }
    if ("defined" in type) {
      const typeName = type.defined;
      const def = definedTypes?.find((d) => d.name === typeName);
      if (def) {
        if (def.type.kind === "struct") {
          return computeStructLayout(def.type.fields, definedTypes);
        } else if (def.type.kind === "enum") {
          return { size: 1, alignment: 1 };
        }
      }
      return { size: 1, alignment: 1 };
    }
  }
  throw new Error(`Unsupported type for struct layout: ${JSON.stringify(type)}`);
}

function computeStructLayout(
  fields: any[],
  definedTypes?: readonly any[]
): { size: number; alignment: number; fieldsWithLayout: any[] } {
  let currentOffset = 0;
  let maxAlign = 1;
  const fieldsWithLayout: any[] = [];

  for (const field of fields) {
    const layout = getTypeLayout(field.type, definedTypes);
    const align = layout.alignment;
    
    // C-layout alignment: offset must be a multiple of the field's alignment
    const paddingNeeded = (align - (currentOffset % align)) % align;
    currentOffset += paddingNeeded;

    fieldsWithLayout.push({
      name: field.name,
      type: field.type,
      offset: currentOffset,
      size: layout.size,
      alignment: align,
    });

    currentOffset += layout.size;
    if (align > maxAlign) {
      maxAlign = align;
    }
  }

  // C-layout padding: struct size must be a multiple of its overall alignment
  const tailPaddingNeeded = (maxAlign - (currentOffset % maxAlign)) % maxAlign;
  const totalSize = currentOffset + tailPaddingNeeded;

  return {
    size: totalSize,
    alignment: maxAlign,
    fieldsWithLayout,
  };
}

function getStructCodec(fields: any[], definedTypes?: readonly any[]): NaclacCodec {
  const { size: totalSize, fieldsWithLayout } = computeStructLayout(fields, definedTypes);

  return {
    encode(value: any): Uint8Array {
      const buffer = new Uint8Array(totalSize);
      const valObj = (value ?? {}) as Record<string, any>;
      
      for (const field of fieldsWithLayout) {
        const codec = getIdlCodec(field.type, definedTypes);
        const encodedField = codec.encode(valObj[field.name]);
        buffer.set(encodedField.slice(0, field.size), field.offset);
      }
      
      return buffer;
    },
    decode(bytes: Uint8Array): any {
      const [val] = this.read(bytes, 0);
      return val;
    },
    read(bytes: Uint8Array, offset: number): [any, number] {
      const result: Record<string, any> = {};
      for (const field of fieldsWithLayout) {
        const codec = getIdlCodec(field.type, definedTypes);
        const [val] = codec.read(bytes, offset + field.offset);
        result[field.name] = val;
      }
      return [result, offset + totalSize];
    }
  };
}

/**
 * Maps an IDL type string (as emitted by build.rs) to its corresponding
 * @solana/codecs codec. Throws a descriptive error for unmapped types.
 *
 * Supported primitives: u8, u16, u32, u64, u128, i8, i16, i32, i64, i128,
 *                       f32, f64, bool, string, publicKey, bytes
 */
export function getIdlCodec(type: any, definedTypes?: readonly any[]): NaclacCodec {
  if (typeof type === "string") {
    switch (type) {
      case "u8":
        return getU8Codec() as unknown as NaclacCodec;
      case "u16":
        return getU16Codec() as unknown as NaclacCodec;
      case "u32":
        return getU32Codec() as unknown as NaclacCodec;
      case "u64":
        return getU64Codec() as unknown as NaclacCodec;
      case "u128":
        return getU128Codec() as unknown as NaclacCodec;
      case "i8":
        return getI8Codec() as unknown as NaclacCodec;
      case "i16":
        return getI16Codec() as unknown as NaclacCodec;
      case "i32":
        return getI32Codec() as unknown as NaclacCodec;
      case "i64":
        return getI64Codec() as unknown as NaclacCodec;
      case "i128":
        return getI128Codec() as unknown as NaclacCodec;
      case "f32":
        return getF32Codec() as unknown as NaclacCodec;
      case "f64":
        return getF64Codec() as unknown as NaclacCodec;
      case "bool":
        return getBooleanCodec() as unknown as NaclacCodec;
      case "string":
      case "String":
        // Borsh dynamic string: 4-byte LE length prefix + UTF-8 bytes
        return addCodecSizePrefix(getUtf8Codec(), getU32Codec()) as unknown as NaclacCodec;
      case "publicKey":
        return getAddressCodec() as unknown as NaclacCodec;
      case "bytes":
        return getBytesCodec() as unknown as NaclacCodec;
      default:
        throw new Error(
          `[Naclac] Unknown IDL type "${type}". ` +
          `Supported types: u8, u16, u32, u64, u128, i8, i16, i32, i64, i128, ` +
          `f32, f64, bool, string, publicKey, bytes.`
        );
    }
  }

  if (typeof type === "object" && type !== null) {
    if ("array" in type) {
      const [innerType, size] = type.array;

      // Special case: [u8; N] — support plain string input with auto-padding
      if (innerType === "u8" && typeof size === "number") {
        const innerCodec = getIdlCodec(innerType, definedTypes) as any;
        const rawCodec = getArrayCodec(innerCodec, { size }) as unknown as NaclacCodec;
        return {
          encode: (value: unknown) => {
            if (typeof value === "string") {
              // Auto-pad / truncate string to fixed size, space-padded
               const buf = new Uint8Array(size);
               const encoded = new TextEncoder().encode(value);
               buf.set(encoded.slice(0, size));
               return buf;
            }
            return rawCodec.encode(value);
          },
          decode: rawCodec.decode,
          read: rawCodec.read,
        };
      }

      return getArrayCodec(getIdlCodec(innerType, definedTypes) as any, { size }) as unknown as NaclacCodec;
    }
    if ("vec" in type) {
      const innerType = type.vec;
      return addCodecSizePrefix(getArrayCodec(getIdlCodec(innerType, definedTypes) as any), getU32Codec()) as unknown as NaclacCodec;
    }
    if ("option" in type) {
      const innerType = type.option;
      return getOptionCodec(getIdlCodec(innerType, definedTypes) as any, { prefix: getU8Codec() }) as unknown as NaclacCodec;
    }
    if ("defined" in type) {
      const typeName = type.defined;
      const def = definedTypes?.find((d) => d.name === typeName);
      if (def) {
        if (def.type.kind === "struct") {
          return getStructCodec(def.type.fields, definedTypes);
        } else if (def.type.kind === "enum") {
          return getU8Codec() as unknown as NaclacCodec;
        }
      }
      return getU8Codec() as unknown as NaclacCodec;
    }
  }

  throw new Error(`[Naclac] Unknown IDL type "${JSON.stringify(type)}". Supported types include primitives, array, vec, option.`);
}
