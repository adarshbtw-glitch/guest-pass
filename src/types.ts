import type { Timestamp } from 'firebase/firestore';

export type PaymentStatus = 'pending' | 'paid';
export type ApprovalStatus = 'pending' | 'approved' | 'denied';
export type OrganizerRole = 'primary' | 'co_organizer';

export interface PartyDetails {
  title: string;
  subtitle: string;
  dateLabel: string;
  timeLabel: string;
  venue: string;
  mapLink: string;
  entryFee: number;
  currency: string;
  maxCapacity: number;
  confirmedHeadcount: number;
  hostName: string;
  dressCode: string;
  updatedAt?: Timestamp;
}

export interface PartyPaymentConfig {
  paymentLink: string;
  upiId: string;
  instructions: string;
  qrDataUrl: string;
  updatedAt?: Timestamp;
}

export interface CafePhoto {
  id: string;
  caption: string;
  imageDataUrl: string;
  sortOrder: number;
  uploadedBy: string;
  createdAt?: Timestamp;
}

export interface CoOrganizerInfo {
  email: string;
  name: string;
  hasSeparatePassword: boolean;
}

export interface GuestRegistration {
  id: string;
  uid: string;
  displayName: string;
  email: string;
  phone: string;
  plusOnes: number;
  note: string;
  paymentStatus: PaymentStatus;
  paymentRef: string;
  approvalStatus: ApprovalStatus;
  organizerNote: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface ConfirmedGuest {
  id: string;
  displayName: string;
  plusOnes: number;
  note: string;
  status: 'confirmed';
  confirmedAt?: Timestamp;
}

export const DEFAULT_PARTY_DETAILS: PartyDetails = {
  title: 'Midnight Terrace Gathering',
  subtitle: 'An intimate rooftop evening with curated vinyl sets, craft drinks, and great company. Entry is confirmed once payment is verified by the host.',
  dateLabel: 'Saturday, Dec 19',
  timeLabel: '8:30 PM – 1:30 AM',
  venue: 'Skyline Terrace, Indiranagar',
  mapLink: '',
  entryFee: 750,
  currency: '₹',
  maxCapacity: 35,
  confirmedHeadcount: 0,
  hostName: 'Adarsh & Gaurav',
  dressCode: 'Smart Evening Casual',
};

export const DEFAULT_PAYMENT_CONFIG: PartyPaymentConfig = {
  paymentLink: '',
  upiId: '',
  instructions: 'Scan the QR code or use the payment link above. Submit your 12-digit transaction reference / UTR below so the host can verify and confirm your spot.',
  qrDataUrl: '',
};
