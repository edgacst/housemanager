import { compressImage } from '@/lib/imageCompress';
import { supabase } from '@/lib/supabase';

/** 공실 홍보: 빈 호실의 조건과 사진을 공개 페이지(/rooms/<공개 번호>)로 만들어 링크로 공유한다. */
export interface Listing {
  public_id: string;
  title: string;
  deposit: number;
  monthly_rent: number;
  maintenance_fee: number;
  available_from: string | null;
  description: string;
  contact_phone: string;
  show_full_address: boolean;
  status: 'open' | 'closed';
  updated_at: string;
  photos: string[];
}

export interface ListingUnit {
  unit_id: string;
  building_id: string;
  building_name: string;
  room_number: string;
  floor: number | null;
  exclusive_area: number | null;
  rooms: number | null;
  bathrooms: number | null;
  vacant: boolean;
  /** 자가 사용(임대 안 함) 호실 */
  owner_use?: boolean;
  can_manage: boolean;
  listing: Listing | null;
}

export interface PublicListing {
  title: string;
  deposit: number;
  monthly_rent: number;
  maintenance_fee: number;
  available_from: string | null;
  description: string;
  contact_phone: string;
  company: string;
  building_type: string;
  address: string;
  building_name: string | null;
  room_number: string | null;
  floor: number | null;
  exclusive_area: number | null;
  rooms: number | null;
  bathrooms: number | null;
  usage: string | null;
  floors_above: number | null;
  has_elevator: boolean | null;
  parking_spaces: number | null;
  approved_on: string | null;
  updated_at: string;
  photos: string[];
}

export const LISTING_PHOTO_LIMIT = 8;

function failure(error: { code?: string; message: string }, fallback: string) {
  return new Error(error.code === 'P0001' || error.code === '42501' ? error.message : fallback);
}

export function listingUrl(publicId: string) {
  return `${window.location.origin}/rooms/${publicId}`;
}

export async function fetchListingUnits(): Promise<ListingUnit[]> {
  const { data, error } = await supabase.rpc('owner_listings');
  if (error) throw failure(error, '호실 목록을 불러오지 못했습니다.');
  return (data ?? []) as ListingUnit[];
}

export interface ListingDraft {
  title: string; deposit: number; monthlyRent: number; maintenanceFee: number; availableFrom: string;
  description: string; contactPhone: string; showFullAddress: boolean; status: 'open' | 'closed';
}

export async function saveListing(unitId: string, draft: ListingDraft): Promise<string> {
  const { data, error } = await supabase.rpc('owner_save_listing', {
    p_unit: unitId, p_title: draft.title.trim(), p_deposit: draft.deposit, p_monthly_rent: draft.monthlyRent, p_maintenance_fee: draft.maintenanceFee,
    p_available_from: draft.availableFrom || null, p_description: draft.description, p_contact_phone: draft.contactPhone,
    p_show_full_address: draft.showFullAddress, p_status: draft.status,
  });
  if (error || typeof data !== 'string') throw error ? failure(error, '공실 홍보를 저장하지 못했습니다.') : new Error('공실 홍보를 저장하지 못했습니다.');
  return data;
}

export async function deleteListing(unitId: string) {
  const { error } = await supabase.rpc('owner_delete_listing', { p_unit: unitId });
  if (error) throw failure(error, '공실 홍보를 지우지 못했습니다.');
}

function base64Of(file: Blob) {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('사진을 읽지 못했습니다.'));
    reader.onload = () => resolve(String(reader.result).split(',')[1] ?? '');
    reader.readAsDataURL(file);
  });
}

/** 사진은 자동으로 줄여서(긴 변 1600px) 올린다. */
export async function addListingPhoto(unitId: string, file: File) {
  if (!/\.(jpe?g|png)$/i.test(file.name.trim())) throw new Error(`"${file.name}"은(는) JPG·PNG 사진이 아닙니다.`);
  const small = await compressImage(file, 'photo');
  const type = small.type === 'image/png' ? 'image/png' : 'image/jpeg';
  const { error } = await supabase.rpc('owner_add_listing_photo', { p_unit: unitId, p_content_type: type, p_base64: await base64Of(small) });
  if (error) throw failure(error, `"${file.name}" 사진을 올리지 못했습니다.`);
}

export async function deleteListingPhoto(photoId: string) {
  const { error } = await supabase.rpc('owner_delete_listing_photo', { p_photo: photoId });
  if (error) throw failure(error, '사진을 지우지 못했습니다.');
}

function toObjectUrl(data: unknown) {
  const { type, base64 } = data as { type: string; base64: string };
  const bytes = Uint8Array.from(atob(base64), (char) => char.charCodeAt(0));
  return URL.createObjectURL(new Blob([bytes], { type }));
}

export async function ownerListingPhotoUrl(photoId: string) {
  const { data, error } = await supabase.rpc('owner_listing_photo', { p_photo: photoId });
  if (error || !data) throw new Error('사진을 불러오지 못했습니다.');
  return toObjectUrl(data);
}

export async function fetchPublicListing(publicId: string): Promise<PublicListing | null> {
  const { data, error } = await supabase.rpc('public_listing', { p_public_id: publicId });
  if (error) throw new Error('홍보 페이지를 불러오지 못했습니다.');
  return (data ?? null) as PublicListing | null;
}

export async function publicListingPhotoUrl(publicId: string, photoId: string) {
  const { data, error } = await supabase.rpc('public_listing_photo', { p_public_id: publicId, p_photo: photoId });
  if (error || !data) throw new Error('사진을 불러오지 못했습니다.');
  return toObjectUrl(data);
}

/** 금액을 "1,000만 원", "55만 원"처럼 짧게 */
export function shortWon(value: number) {
  if (!value) return '0원';
  if (value >= 100_000_000) {
    const eok = Math.floor(value / 100_000_000);
    const man = Math.round((value % 100_000_000) / 10_000);
    return `${eok}억${man ? ` ${man.toLocaleString('ko-KR')}만` : ''} 원`;
  }
  if (value >= 10_000 && value % 10_000 === 0) return `${(value / 10_000).toLocaleString('ko-KR')}만 원`;
  return `${value.toLocaleString('ko-KR')}원`;
}
