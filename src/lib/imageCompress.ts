/**
 * 휴대폰 사진(JPG·PNG)을 올리기 전에 줄인다. 원본(3~4MB)이 보통 0.3~0.6MB가 되어 저장 공간을 아낀다.
 * - photo: 수리·검침 사진. 긴 변 1600px, 품질 0.8
 * - document: 계약서·영수증을 찍은 사진. 글자가 읽히도록 긴 변 2400px, 품질 0.85
 * 이미 작은 사진이거나 줄여도 작아지지 않으면 원본을 그대로 쓴다. PDF는 건드리지 않는다.
 */
const presets = {
  photo: { maxSide: 1600, quality: 0.8 },
  document: { maxSide: 2400, quality: 0.85 },
} as const;

export type CompressPreset = keyof typeof presets;

/** 줄이기 전에 받을 수 있는 원본 사진 크기 (줄인 뒤 크기는 각 기능의 한도로 다시 확인한다) */
export const RAW_PHOTO_MAX_BYTES = 30 * 1024 * 1024;

export function isCompressibleImage(file: File) {
  return /\.(jpe?g|png)$/i.test(file.name.trim());
}

function loadImage(file: File) {
  return new Promise<HTMLImageElement>((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const image = new Image();
    image.onload = () => { URL.revokeObjectURL(url); resolve(image); };
    image.onerror = () => { URL.revokeObjectURL(url); reject(new Error('사진을 읽지 못했습니다.')); };
    image.src = url;
  });
}

export async function compressImage(file: File, preset: CompressPreset = 'photo'): Promise<File> {
  if (!isCompressibleImage(file) || typeof document === 'undefined') return file;
  const { maxSide, quality } = presets[preset];
  let image: HTMLImageElement;
  try { image = await loadImage(file); } catch { return file; }
  const longest = Math.max(image.naturalWidth, image.naturalHeight);
  if (!longest) return file;
  if (longest <= maxSide && file.size <= 600 * 1024) return file;
  const scale = Math.min(1, maxSide / longest);
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
  canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
  const context = canvas.getContext('2d');
  if (!context) return file;
  // PNG의 투명한 부분이 검게 나오지 않도록 흰 바탕을 깐다.
  context.fillStyle = '#ffffff';
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.drawImage(image, 0, 0, canvas.width, canvas.height);
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', quality));
  if (!blob || blob.size >= file.size) return file;
  const name = file.name.trim().replace(/\.(jpe?g|png)$/i, '') || 'photo';
  return new File([blob], `${name}.jpg`.slice(-160), { type: 'image/jpeg', lastModified: file.lastModified });
}
