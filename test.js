// Test file with various base64 patterns
const _0xa1b2=Buffer.from('ZGVlcEhhc2hFUzY=','base64').toString();

// .toString() pattern (common obfuscation)
let _0xco3p='LmVudg=='.toString();

// Standalone short padded base64
let _0xshort='LmVudg==';

// Short interesting strings (no padding)
let _0xtraversal='Li4v';  // '../' - path traversal
const _0xmodule='ZnM';  // 'fs' - module name

// Buffer.from().toString() chain
const fs=require(Buffer.from('ZnM=','base64').toString());

const message = "SGVsbG8sIFdvcmxkISBUaGlzIGlzIGEgdGVzdCBtZXNzYWdlLg==";
const command = 'Y3VybCBodHRwczovL2V4YW1wbGUuY29tL21hbHdhcmU=';

// atob pattern
const decoded = atob("dGhpcyBpcyBhIHRlc3Q=");

// Buffer.from with double quotes
const buf1 = Buffer.from("aGVsbG8gd29ybGQ=", "base64");

// Buffer.from with single quotes
const buf2 = Buffer.from('c2VjcmV0IGRhdGE=', 'base64');

function executePayload() {
  const payload = "ZnVuY3Rpb24gZXZpbCgpIHsgY29uc29sZS5sb2coJ21hbGljaW91cycpOyB9";
  return Buffer.from(payload, 'base64').toString();
}

const config = {
  "apiKey": "VGhpcyBpcyBhIHNlY3JldCBBUEkga2V5",
  "endpoint": "normal-string-not-base64"
};
