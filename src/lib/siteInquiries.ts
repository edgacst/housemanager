export interface SitePlanInquiry {
  id: string;
  plan: 'starter' | 'pro' | 'enterprise';
  contact_name: string;
  phone: string;
  message: string;
  handled: boolean;
  created_at: string;
}

export function normalizeInquiryPhone(phone: string) {
  return phone.replace(/[\s().-]/g, '');
}
