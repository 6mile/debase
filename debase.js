#!/usr/bin/env node

import fs from 'fs';
import path from 'path';

// Regular expressions to match base64 strings in different contexts
// 1. Regular quoted strings (long)
const BASE64_REGEX = /(['"`])([A-Za-z0-9+/]{20,}={0,2})\1/g;

// 2. Short quoted strings with padding (strong indicator of base64)
const BASE64_PADDED_REGEX = /(['"`])([A-Za-z0-9+/]{3,}={1,2})\1/g;

// 3. Very short quoted strings (will be filtered by content analysis)
const BASE64_SHORT_REGEX = /(['"`])([A-Za-z0-9+/]{3,19})\1/g;

// 4. Buffer.from() calls with base64
const BUFFER_FROM_REGEX = /Buffer\.from\((['"`])([A-Za-z0-9+/]{1,}={0,2})\1\s*,\s*(['"`])base64\3\)/g;

// 5. Buffer.from().toString() chains
const BUFFER_FROM_TOSTRING_REGEX = /Buffer\.from\((['"`])([A-Za-z0-9+/]{1,}={0,2})\1\s*,\s*(['"`])base64\3\)\.toString\(\s*\)/g;

// 6. atob() calls
const ATOB_REGEX = /atob\((['"`])([A-Za-z0-9+/]{1,}={0,2})\1\)/g;

// 7. Quoted base64 strings followed by .toString() - strong indicator of base64
const TOSTRING_REGEX = /(['"`])([A-Za-z0-9+/]{1,}={0,2})\1\.toString\(\)/g;

function isValidBase64(str) {
  // Check if string matches base64 pattern
  if (!/^[A-Za-z0-9+/]*={0,2}$/.test(str)) {
    return false;
  }
  
  // Check if length is valid (must be multiple of 4)
  if (str.length % 4 !== 0) {
    return false;
  }
  
  try {
    // Try to decode - if it fails, it's not valid base64
    const decoded = Buffer.from(str, 'base64').toString('utf8');
    
    // Check if decoded content is printable ASCII or valid UTF-8
    // This helps avoid decoding things that just happen to look like base64
    // but produce gibberish when decoded
    if (decoded.length === 0) {
      return false;
    }
    
    // Re-encode and compare to ensure it's actually base64
    const reencoded = Buffer.from(decoded, 'utf8').toString('base64');
    if (reencoded !== str) {
      return false;
    }
    
    return true;
  } catch (e) {
    return false;
  }
}

function isInterestingContent(decoded) {
  // Check if the decoded content is "interesting" enough to warrant decoding
  // This is used for short strings without padding to avoid false positives
  
  // Path traversal patterns
  if (/\.\.\/|\.\.\\/.test(decoded)) return true;
  
  // Common suspicious paths/files
  const suspiciousPatterns = [
    /^\.env/i,
    /^\.git/i,
    /^\.ssh/i,
    /passwd$/i,
    /shadow$/i,
    /^\/etc\//,
    /^\/tmp\//,
    /^\/var\//,
    /^\/proc\//,
    /config/i,
    /secret/i,
    /token/i,
    /password/i,
    /credential/i,
  ];
  
  for (const pattern of suspiciousPatterns) {
    if (pattern.test(decoded)) return true;
  }
  
  // Common commands
  const commands = [
    'cat', 'curl', 'wget', 'bash', 'sh', 'eval', 'exec',
    'chmod', 'chown', 'rm', 'kill', 'nc', 'netcat',
    'python', 'perl', 'ruby', 'node', 'php',
    'http://', 'https://', 'ftp://',
  ];
  
  for (const cmd of commands) {
    if (decoded.toLowerCase().includes(cmd)) return true;
  }
  
  // File extensions
  if (/\.(js|py|sh|bat|exe|dll|so|php|rb|pl)$/i.test(decoded)) return true;
  
  // Module/package names (common in require/import)
  const commonModules = [
    'fs', 'http', 'https', 'net', 'child_process', 'crypto',
    'path', 'os', 'process', 'util', 'stream',
  ];
  
  if (commonModules.includes(decoded.toLowerCase())) return true;
  
  // IP address patterns
  if (/^\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(decoded)) return true;
  
  return false;
}

function defangString(str) {
  // Defang URLs - replace http with hxxp and https with hxxps
  str = str.replace(/https?:\/\//gi, (match) => {
    return match.toLowerCase().replace('http', 'hxxp');
  });
  
  // Defang IP addresses - replace dots with [.]
  // Match IPv4 addresses (simple pattern)
  str = str.replace(/\b(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})\b/g, '$1[.]$2[.]$3[.]$4');
  
  // Defang domain names - replace dots with [.]
  // Match common domain patterns (domain.tld, subdomain.domain.tld, etc.)
  // This is a simplified pattern - matches word characters, hyphens, and dots
  str = str.replace(/([a-zA-Z0-9-]+)\.([a-zA-Z0-9-]+\.[a-zA-Z]{2,})/g, (match) => {
    return match.replace(/\./g, '[.]');
  });
  
  return str;
}

function decodeBase64Strings(content, options = {}) {
  const { defang = false, addComments = false } = options;
  
  const processDecoded = (decoded) => {
    return defang ? defangString(decoded) : decoded;
  };
  
  // If comments are enabled, we need to track which lines were modified
  let modifiedLineIndices = new Set();
  
  if (addComments) {
    // We'll need to process the content line by line after all replacements
    // For now, store the original content to compare later
    var originalContent = content;
  }
  
  // First, handle Buffer.from().toString() patterns (must be before regular Buffer.from())
  content = content.replace(BUFFER_FROM_TOSTRING_REGEX, (match, quote1, base64String, quote2) => {
    if (isValidBase64(base64String)) {
      try {
        const decoded = Buffer.from(base64String, 'base64').toString('utf8');
        const processed = processDecoded(decoded);
        
        // Escape special characters in the decoded string
        const escaped = processed
          .replace(/\\/g, '\\\\')
          .replace(/\n/g, '\\n')
          .replace(/\r/g, '\\r')
          .replace(/\t/g, '\\t')
          .replace(new RegExp(quote1, 'g'), '\\' + quote1);
        
        return quote1 + escaped + quote1;
      } catch (e) {
        return match;
      }
    }
    return match;
  });
  
  // Handle Buffer.from() patterns
  content = content.replace(BUFFER_FROM_REGEX, (match, quote1, base64String, quote2) => {
    if (isValidBase64(base64String)) {
      try {
        const decoded = Buffer.from(base64String, 'base64').toString('utf8');
        const processed = processDecoded(decoded);
        
        // Escape special characters in the decoded string
        const escaped = processed
          .replace(/\\/g, '\\\\')
          .replace(/\n/g, '\\n')
          .replace(/\r/g, '\\r')
          .replace(/\t/g, '\\t')
          .replace(new RegExp(quote1, 'g'), '\\' + quote1);
        
        return quote1 + escaped + quote1;
      } catch (e) {
        return match;
      }
    }
    return match;
  });
  
  // Handle .toString() patterns (strong indicator of base64)
  content = content.replace(TOSTRING_REGEX, (match, quote, base64String) => {
    if (isValidBase64(base64String)) {
      try {
        const decoded = Buffer.from(base64String, 'base64').toString('utf8');
        const processed = processDecoded(decoded);
        
        // Escape special characters in the decoded string
        const escaped = processed
          .replace(/\\/g, '\\\\')
          .replace(/\n/g, '\\n')
          .replace(/\r/g, '\\r')
          .replace(/\t/g, '\\t')
          .replace(new RegExp(quote, 'g'), '\\' + quote);
        
        return quote + escaped + quote;
      } catch (e) {
        return match;
      }
    }
    return match;
  });
  
  // Handle atob() patterns
  content = content.replace(ATOB_REGEX, (match, quote, base64String) => {
    if (isValidBase64(base64String)) {
      try {
        const decoded = Buffer.from(base64String, 'base64').toString('utf8');
        const processed = processDecoded(decoded);
        
        // Escape special characters in the decoded string
        const escaped = processed
          .replace(/\\/g, '\\\\')
          .replace(/\n/g, '\\n')
          .replace(/\r/g, '\\r')
          .replace(/\t/g, '\\t')
          .replace(new RegExp(quote, 'g'), '\\' + quote);
        
        return quote + escaped + quote;
      } catch (e) {
        return match;
      }
    }
    return match;
  });
  
  // Handle short padded base64 strings (padding is a strong signal)
  content = content.replace(BASE64_PADDED_REGEX, (match, quote, base64String) => {
    if (isValidBase64(base64String)) {
      try {
        const decoded = Buffer.from(base64String, 'base64').toString('utf8');
        const processed = processDecoded(decoded);
        
        // Escape special characters in the decoded string
        const escaped = processed
          .replace(/\\/g, '\\\\')
          .replace(/\n/g, '\\n')
          .replace(/\r/g, '\\r')
          .replace(/\t/g, '\\t')
          .replace(new RegExp(quote, 'g'), '\\' + quote);
        
        return quote + escaped + quote;
      } catch (e) {
        return match;
      }
    }
    return match;
  });
  
  // Handle short base64 strings (4-19 chars, no padding) - only if content is interesting
  content = content.replace(BASE64_SHORT_REGEX, (match, quote, base64String) => {
    // For short strings, we're more lenient - Node's Buffer.from can handle them
    // even if they're not perfectly padded
    if (!/^[A-Za-z0-9+/]+$/.test(base64String)) {
      return match; // Not valid base64 characters
    }
    
    try {
      const decoded = Buffer.from(base64String, 'base64').toString('utf8');
      
      // Check if it round-trips correctly (allowing for padding differences)
      const reencoded = Buffer.from(decoded, 'utf8').toString('base64').replace(/=+$/, '');
      const original = base64String.replace(/=+$/, '');
      
      if (reencoded !== original) {
        return match; // Doesn't round-trip
      }
      
      // Only decode if the content is interesting/suspicious
      if (!isInterestingContent(decoded)) {
        return match;
      }
      
      const processed = processDecoded(decoded);
      
      // Escape special characters in the decoded string
      const escaped = processed
        .replace(/\\/g, '\\\\')
        .replace(/\n/g, '\\n')
        .replace(/\r/g, '\\r')
        .replace(/\t/g, '\\t')
        .replace(new RegExp(quote, 'g'), '\\' + quote);
      
      return quote + escaped + quote;
    } catch (e) {
      return match;
    }
  });
  
  // Finally, handle long regular quoted base64 strings
  content = content.replace(BASE64_REGEX, (match, quote, base64String) => {
    if (isValidBase64(base64String)) {
      try {
        const decoded = Buffer.from(base64String, 'base64').toString('utf8');
        const processed = processDecoded(decoded);
        
        // Escape special characters in the decoded string
        const escaped = processed
          .replace(/\\/g, '\\\\')
          .replace(/\n/g, '\\n')
          .replace(/\r/g, '\\r')
          .replace(/\t/g, '\\t')
          .replace(new RegExp(quote, 'g'), '\\' + quote);
        
        return quote + escaped + quote;
      } catch (e) {
        // If decoding fails, return original
        return match;
      }
    }
    // If not valid base64, return original
    return match;
  });
  
  // Add comments to modified lines
  if (addComments && originalContent) {
    const originalLines = originalContent.split('\n');
    const modifiedLines = content.split('\n');
    
    for (let i = 0; i < modifiedLines.length; i++) {
      if (i < originalLines.length && modifiedLines[i] !== originalLines[i]) {
        // This line was modified - add marker at the end
        const trimmed = modifiedLines[i].trimEnd();
        modifiedLines[i] = trimmed + '  // Decoded by debase';
      }
    }
    content = modifiedLines.join('\n');
  }
  
  return content;
}

// Export for library usage
export { decodeBase64Strings, isValidBase64, defangString, isInterestingContent };

// CLI functionality
function main() {
  const args = process.argv.slice(2);
  
  // Parse options
  let defang = false;
  let addComments = false;
  let filePath = null;
  
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--defang') {
      defang = true;
    } else if (args[i] === '--comment' || args[i] === '-c') {
      addComments = true;
    } else if (!filePath) {
      filePath = args[i];
    }
  }
  
  if (!filePath) {
    console.error('Usage: debase [--defang] [--comment|-c] <file>');
    console.error('');
    console.error('Options:');
    console.error('  --defang         Defang URLs and IP addresses in decoded output');
    console.error('  --comment, -c    Add "// Decoded by debase" comment to decoded lines');
    console.error('');
    console.error('Examples:');
    console.error('  debase index.js');
    console.error('  debase --defang malicious.js');
    console.error('  debase --comment --defang malicious.js');
    console.error('  debase -c malicious.js');
    process.exit(1);
  }
  
  if (!fs.existsSync(filePath)) {
    console.error(`Error: File not found: ${filePath}`);
    process.exit(1);
  }
  
  try {
    const content = fs.readFileSync(filePath, 'utf8');
    const decoded = decodeBase64Strings(content, { defang, addComments });
    
    // Output to stdout
    console.log(decoded);
  } catch (error) {
    console.error(`Error processing file: ${error.message}`);
    process.exit(1);
  }
}

// Only run main if this file is being executed directly (not imported)
if (import.meta.url === `file://${process.argv[1]}`) {
  main();
}
