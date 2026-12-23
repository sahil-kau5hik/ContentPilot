const MB = 1024 * 1024;

export const LIMITS = {
  zipBytes: 100 * MB,        // uploaded archive
  totalBytes: 200 * MB,      // sum of all extracted files, guards against zip bombs
  maxEntries: 500,
  imageBytes: 5 * MB,
  pdfBytes: 20 * MB,
  textChars: 3000,           // LinkedIn post limit used throughout the app
  textBytes: 64 * 1024,
  manifestBytes: 1 * MB,
};
