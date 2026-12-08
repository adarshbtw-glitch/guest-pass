// Validation constants synchronized verbatim with firebase-blueprint.json

export const VALIDATION_LIMITS = {
  UID_PATTERN: /^[a-zA-Z0-9_\-]+$/,
  PAYMENT_LINK_PATTERN: /^(|(https|upi):\/\/.+)$/,
  MAP_LINK_PATTERN: /^(|https:\/\/.+)$/,
  QR_DATA_URL_PATTERN: /^(|data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+)$/,
  CAFE_PHOTO_DATA_URL_PATTERN: /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/,
  EMAIL_PATTERN: /^[^@\s]+@[^@\s]+\.[^@\s]+$/,
  PARTY_TITLE_MAX: 100,
  PARTY_SUBTITLE_MAX: 200,
  PARTY_DATE_MAX: 60,
  PARTY_TIME_MAX: 60,
  PARTY_VENUE_MAX: 160,
  MAP_LINK_MAX: 500,
  PARTY_CURRENCY_MAX: 8,
  PARTY_HOST_MAX: 80,
  PARTY_DRESS_MAX: 120,
  PARTY_FEE_MAX: 100000,
  PARTY_CAPACITY_MIN: 1,
  PARTY_CAPACITY_MAX: 5000,
  PAYMENT_LINK_MAX: 500,
  UPI_ID_MAX: 120,
  PAYMENT_INSTRUCTIONS_MAX: 400,
  QR_DATA_URL_MAX: 150000,
  CAFE_PHOTO_CAPTION_MAX: 120,
  CAFE_PHOTO_DATA_URL_MAX: 150000,
  CAFE_PHOTO_MAX_COUNT: 6,
  CO_ORGANIZER_EMAIL_MAX: 160,
  CO_ORGANIZER_NAME_MAX: 80,
  GUEST_NAME_MAX: 80,
  GUEST_EMAIL_MAX: 160,
  GUEST_PHONE_MAX: 30,
  GUEST_PLUS_ONES_MAX: 5,
  GUEST_NOTE_MAX: 200,
  CONFIRMED_NOTE_MAX: 120,
  PAYMENT_REF_MAX: 120,
  ORGANIZER_NOTE_MAX: 200,
} as const;

export function sanitizeText(value: string, maxLen: number): string {
  return value.trim().slice(0, maxLen);
}

export function isSafePaymentUrl(url: string): boolean {
  const trimmed = url.trim();
  if (trimmed === '') return true;
  if (trimmed.length > VALIDATION_LIMITS.PAYMENT_LINK_MAX) return false;
  return VALIDATION_LIMITS.PAYMENT_LINK_PATTERN.test(trimmed);
}

export function isSafeHttpsUrl(url: string): boolean {
  const trimmed = url.trim();
  if (trimmed === '') return true;
  if (trimmed.length > VALIDATION_LIMITS.MAP_LINK_MAX) return false;
  return VALIDATION_LIMITS.MAP_LINK_PATTERN.test(trimmed);
}

export function isValidQrDataUrl(dataUrl: string): boolean {
  if (dataUrl === '') return true;
  if (dataUrl.length > VALIDATION_LIMITS.QR_DATA_URL_MAX) return false;
  return VALIDATION_LIMITS.QR_DATA_URL_PATTERN.test(dataUrl);
}

export function isValidCafePhotoDataUrl(dataUrl: string): boolean {
  if (dataUrl.length < 10 || dataUrl.length > VALIDATION_LIMITS.CAFE_PHOTO_DATA_URL_MAX) {
    return false;
  }
  return VALIDATION_LIMITS.CAFE_PHOTO_DATA_URL_PATTERN.test(dataUrl);
}

async function compressImageViaCanvas(
  file: File,
  maxDim: number,
  maxLength: number,
  preferPng: boolean
): Promise<string> {
  if (!file.type.startsWith('image/')) {
    throw new Error('Please select a PNG, JPG, or WebP image file.');
  }
  if (file.size > 12 * 1024 * 1024) {
    throw new Error('Image file must be under 12 MB.');
  }

  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Could not decode the selected image.'));
      el.src = objectUrl;
    });

    const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
    const width = Math.max(1, Math.round(img.width * scale));
    const height = Math.max(1, Math.round(img.height * scale));

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('Canvas 2D context is unavailable.');
    }

    if (preferPng) {
      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(0, 0, width, height);
    }
    ctx.drawImage(img, 0, 0, width, height);

    let result = preferPng
      ? canvas.toDataURL('image/png')
      : canvas.toDataURL('image/webp', 0.84);

    if (result.length > maxLength) {
      result = canvas.toDataURL('image/webp', 0.78);
    }
    if (result.length > maxLength) {
      result = canvas.toDataURL('image/jpeg', 0.72);
    }
    if (result.length > maxLength) {
      result = canvas.toDataURL('image/jpeg', 0.55);
    }

    if (result.length > maxLength) {
      throw new Error('Image is still too large after compression. Please choose a smaller image.');
    }
    return result;
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

export async function compressQrImageFile(file: File): Promise<string> {
  const result = await compressImageViaCanvas(file, 420, VALIDATION_LIMITS.QR_DATA_URL_MAX, true);
  if (!isValidQrDataUrl(result)) {
    throw new Error('Invalid QR image format.');
  }
  return result;
}

export async function compressCafePhotoFile(file: File): Promise<string> {
  const result = await compressImageViaCanvas(file, 840, VALIDATION_LIMITS.CAFE_PHOTO_DATA_URL_MAX, false);
  if (!isValidCafePhotoDataUrl(result)) {
    throw new Error('Invalid cafe photo format.');
  }
  return result;
}
