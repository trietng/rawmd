import { XMLParser } from "fast-xml-parser";

const xmlParser = new XMLParser({
  removeNSPrefix: true,
  ignoreAttributes: true,
  parseTagValue: false,
  trimValues: true,
});

export type XmlRecord = Record<string, unknown>;

/**
 * Parses S3 ListObjectsV2 and WebDAV PROPFIND XML responses using `fast-xml-parser`
 * (namespace-agnostic, handles CDATA, XML comments, and entities identically across Web & Node).
 */
export function parseXml(xml: string): XmlRecord {
  if (!xml.trim()) return {};
  const parsed = xmlParser.parse(xml);
  return isXmlRecord(parsed) ? parsed : {};
}

export function isXmlRecord(value: unknown): value is XmlRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Case-insensitive property lookup on a parsed XML element object.
 */
export function getXmlProp(
  node: unknown,
  localName: string
): unknown {
  if (!isXmlRecord(node)) return undefined;
  if (localName in node) {
    return node[localName];
  }
  const target = localName.toLowerCase();
  for (const key of Object.keys(node)) {
    if (key.toLowerCase() === target) {
      return node[key];
    }
  }
  return undefined;
}

/**
 * Normalizes a single or repeated XML child element into an array.
 */
export function toXmlArray(value: unknown): unknown[] {
  if (value === undefined || value === null) return [];
  return Array.isArray(value) ? value : [value];
}

/**
 * Extracts trimmed text content from a parsed XML value, or null if absent/empty.
 */
export function xmlText(value: unknown): string | null {
  if (typeof value === "string") {
    const trimmed = value.trim();
    return trimmed.length > 0 ? trimmed : null;
  }
  if (typeof value === "number" || typeof value === "boolean") {
    return String(value);
  }
  if (isXmlRecord(value) && typeof value["#text"] === "string") {
    const trimmed = value["#text"].trim();
    return trimmed.length > 0 ? trimmed : null;
  }
  return null;
}
