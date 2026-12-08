import React, { useEffect, useMemo, useState } from 'react';
import type { User } from 'firebase/auth';
import { doc, serverTimestamp, setDoc, updateDoc } from 'firebase/firestore';
import {
  Calendar,
  Camera,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  CreditCard,
  ExternalLink,
  Lock,
  LogOut,
  MapPin,
  Search,
  Sparkles,
  Users,
  X,
  XCircle,
} from 'lucide-react';
import { db, handleFirestoreError, OperationType } from '../firebase';
import type {
  CafePhoto,
  ConfirmedGuest,
  GuestRegistration,
  PartyDetails,
  PartyPaymentConfig,
  PaymentStatus,
} from '../types';
import { isSafeHttpsUrl, isSafePaymentUrl, sanitizeText, VALIDATION_LIMITS } from '../validation';

interface GuestPortalProps {
  user: User | null;
  authReady: boolean;
  party: PartyDetails;
  paymentConfig: PartyPaymentConfig;
  cafePhotos: CafePhoto[];
  confirmedGuests: ConfirmedGuest[];
  myRegistration: GuestRegistration | null;
  registrationLoading: boolean;
  onSignIn: () => Promise<void>;
  onSignOut: () => Promise<void>;
}

const HERO_IMAGE_URL = '/src/assets/images/hero_party_terrace_1796729994488.jpg';
const LOUNGE_IMAGE_URL = '/src/assets/images/host_lounge_detail_1796729993457.jpg';

export const GuestPortal: React.FC<GuestPortalProps> = ({
  user,
  authReady,
  party,
  paymentConfig,
  cafePhotos,
  confirmedGuests,
  myRegistration,
  registrationLoading,
  onSignIn,
  onSignOut,
}) => {
  const [heroImgFailed, setHeroImgFailed] = useState(false);
  const [loungeImgFailed, setLoungeImgFailed] = useState(false);
  const [guestSearch, setGuestSearch] = useState('');
  const [copiedUpi, setCopiedUpi] = useState(false);
  const [signingIn, setSigningIn] = useState(false);
  const [lightboxPhoto, setLightboxPhoto] = useState<CafePhoto | null>(null);

  // Registration form state
  const [displayName, setDisplayName] = useState('');
  const [phone, setPhone] = useState('');
  const [plusOnes, setPlusOnes] = useState(0);
  const [note, setNote] = useState('');
  const [paymentStatus, setPaymentStatus] = useState<PaymentStatus>('paid');
  const [paymentRef, setPaymentRef] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState('');
  const [formSuccess, setFormSuccess] = useState('');

  useEffect(() => {
    if (myRegistration) {
      setDisplayName(myRegistration.displayName);
      setPhone(myRegistration.phone);
      setPlusOnes(myRegistration.plusOnes);
      setNote(myRegistration.note);
      setPaymentStatus(myRegistration.paymentStatus);
      setPaymentRef(myRegistration.paymentRef);
    } else if (user) {
      setDisplayName((prev) => prev || user.displayName || '');
    }
  }, [myRegistration, user]);

  useEffect(() => {
    if (!lightboxPhoto) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setLightboxPhoto(null);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [lightboxPhoto]);

  const totalConfirmedHeadcount = useMemo(() => {
    return confirmedGuests.reduce((acc, g) => acc + 1 + (g.plusOnes || 0), 0);
  }, [confirmedGuests]);

  const spotsRemaining = Math.max(0, party.maxCapacity - totalConfirmedHeadcount);

  const filteredGuests = useMemo(() => {
    const q = guestSearch.trim().toLowerCase();
    if (!q) return confirmedGuests;
    return confirmedGuests.filter(
      (g) =>
        g.displayName.toLowerCase().includes(q) ||
        (g.note && g.note.toLowerCase().includes(q))
    );
  }, [confirmedGuests, guestSearch]);

  const totalDue = useMemo(() => {
    return (1 + plusOnes) * party.entryFee;
  }, [plusOnes, party.entryFee]);

  const hasPaymentMethod =
    Boolean(paymentConfig.qrDataUrl) ||
    Boolean(paymentConfig.paymentLink) ||
    Boolean(paymentConfig.upiId);

  const handleCopyUpi = async () => {
    if (!paymentConfig.upiId) return;
    try {
      await navigator.clipboard.writeText(paymentConfig.upiId);
      setCopiedUpi(true);
      setTimeout(() => setCopiedUpi(false), 2000);
    } catch {
      // Clipboard blocked in iframe fallback
    }
  };

  const handleGoogleSignIn = async () => {
    setFormError('');
    setSigningIn(true);
    try {
      await onSignIn();
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Unable to sign in with Google.');
    } finally {
      setSigningIn(false);
    }
  };

  const handleSubmitRegistration = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user) return;
    setFormError('');
    setFormSuccess('');

    const cleanName = sanitizeText(displayName, VALIDATION_LIMITS.GUEST_NAME_MAX);
    const cleanPhone = sanitizeText(phone, VALIDATION_LIMITS.GUEST_PHONE_MAX);
    const cleanNote = sanitizeText(note, VALIDATION_LIMITS.GUEST_NOTE_MAX);
    const cleanRef = sanitizeText(paymentRef, VALIDATION_LIMITS.PAYMENT_REF_MAX);
    const safePlusOnes = Math.max(0, Math.min(VALIDATION_LIMITS.GUEST_PLUS_ONES_MAX, Math.floor(plusOnes)));

    if (!cleanName) {
      setFormError('Please enter your full name for the guest list.');
      return;
    }

    if (paymentStatus === 'paid' && !cleanRef) {
      setFormError('Please include your transaction ID / UTR or payment reference.');
      return;
    }

    if (!user.email) {
      setFormError('Your Google account must have an email address.');
      return;
    }

    setSubmitting(true);
    const regPath = `registrations/${user.uid}`;
    try {
      if (!myRegistration) {
        await setDoc(doc(db, 'registrations', user.uid), {
          uid: user.uid,
          displayName: cleanName,
          email: sanitizeText(user.email, VALIDATION_LIMITS.GUEST_EMAIL_MAX),
          phone: cleanPhone,
          plusOnes: safePlusOnes,
          note: cleanNote,
          paymentStatus,
          paymentRef: cleanRef,
          approvalStatus: 'pending',
          organizerNote: '',
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        setFormSuccess(
          paymentStatus === 'paid'
            ? 'Registration and payment reference submitted. Waiting for host approval.'
            : 'Spot requested. Complete payment and add your reference when ready.'
        );
      } else {
        if (myRegistration.approvalStatus !== 'pending') {
          setFormError('Approved or closed registrations cannot be edited.');
          setSubmitting(false);
          return;
        }
        await updateDoc(doc(db, 'registrations', user.uid), {
          displayName: cleanName,
          phone: cleanPhone,
          plusOnes: safePlusOnes,
          note: cleanNote,
          paymentStatus,
          paymentRef: cleanRef,
          updatedAt: serverTimestamp(),
        });
        setFormSuccess('Your registration and payment details have been updated.');
      }
    } catch (error) {
      handleFirestoreError(error, myRegistration ? OperationType.UPDATE : OperationType.CREATE, regPath);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-14 pb-20">
      {/* Hero Section */}
      <section id="party-info" className="pt-4">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-10 items-stretch">
          <div className="lg:col-span-6 flex flex-col justify-between bg-[#131519] border border-white/10 rounded-xl p-7 sm:p-10">
            <div className="space-y-6">
              <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs font-medium text-amber-400">
                <span>Private Guest List</span>
                <span aria-hidden="true" className="text-white/25">·</span>
                <span className="text-[#A1A5AE]">Hosted by {party.hostName}</span>
                <span aria-hidden="true" className="text-white/25">·</span>
                <span className="text-[#A1A5AE]">Approval Required</span>
              </div>

              <h1
                className="font-display font-semibold tracking-tight text-[#F4F2EE] leading-[1.08]"
                style={{ fontSize: 'clamp(2.25rem, 3.8vw, 3.35rem)', textWrap: 'balance' }}
              >
                {party.title}
              </h1>

              <p className="text-[15px] sm:text-base text-[#A1A5AE] leading-relaxed max-w-xl">
                {party.subtitle}
              </p>

              <div className="pt-2 space-y-3 border-t border-white/10 text-sm text-[#D6D3CD]">
                <div className="flex items-center gap-3 pt-3">
                  <Calendar className="w-4 h-4 text-amber-400 shrink-0" />
                  <span>{party.dateLabel} · {party.timeLabel}</span>
                </div>
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                  <MapPin className="w-4 h-4 text-amber-400 shrink-0" />
                  <span>{party.venue}</span>
                  {party.mapLink && isSafeHttpsUrl(party.mapLink) && (
                    <a
                      href={party.mapLink}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 text-xs font-medium text-amber-400 hover:text-amber-300 underline underline-offset-4 whitespace-nowrap shrink-0"
                    >
                      Open in Maps
                      <ExternalLink className="w-3 h-3" />
                    </a>
                  )}
                </div>
                {party.dressCode && (
                  <div className="flex items-center gap-3">
                    <Sparkles className="w-4 h-4 text-amber-400 shrink-0" />
                    <span>Dress code: {party.dressCode}</span>
                  </div>
                )}
              </div>
            </div>

            <div className="pt-8 flex flex-wrap items-center gap-4">
              <a
                href="#your-pass"
                className="inline-flex items-center justify-center px-6 py-3 text-sm font-semibold bg-amber-500 text-[#0B0C0E] rounded-lg hover:bg-amber-400 transition-colors whitespace-nowrap shrink-0"
              >
                {myRegistration?.approvalStatus === 'approved'
                  ? 'View Confirmed Pass'
                  : myRegistration
                    ? 'Check Your Status'
                    : 'Register & Pay'}
              </a>
              <a
                href="#guest-list"
                className="inline-flex items-center justify-center px-5 py-3 text-sm font-medium text-[#F4F2EE] bg-white/[0.04] border border-white/10 rounded-lg hover:bg-white/[0.08] transition-colors whitespace-nowrap shrink-0"
              >
                See Who's Coming
              </a>
            </div>
          </div>

          <div className="lg:col-span-6 relative rounded-xl overflow-hidden border border-white/10 min-h-[300px] lg:min-h-[420px] bg-[#131519]">
            {!heroImgFailed ? (
              <img
                src={HERO_IMAGE_URL}
                alt={`${party.title} rooftop venue setting`}
                referrerPolicy="no-referrer"
                onError={() => setHeroImgFailed(true)}
                className="w-full h-full object-cover lg:h-full"
              />
            ) : (
              <div className="w-full h-full flex flex-col items-center justify-center bg-gradient-to-br from-[#191C22] via-[#131519] to-[#0B0C0E] p-8 text-center">
                <Users className="w-10 h-10 text-amber-400/70 mb-3" />
                <p className="font-display text-lg font-medium text-[#F4F2EE]">{party.title}</p>
                <p className="text-xs text-[#8D929C] mt-1">{party.venue}</p>
              </div>
            )}
            <div className="absolute inset-0 bg-gradient-to-t from-black/80 via-black/25 to-transparent pointer-events-none" />
            <div className="absolute bottom-5 left-6 right-6 flex items-end justify-between gap-4">
              <div>
                <p className="text-xs text-white/70">Confirmed Entry</p>
                <p className="font-mono text-lg font-medium text-white tabular-nums">
                  {totalConfirmedHeadcount} / {party.maxCapacity} spots filled
                </p>
              </div>
              <div className="text-right">
                <p className="text-xs text-white/70">Remaining</p>
                <p className="font-mono text-lg font-medium text-amber-400 tabular-nums">
                  {spotsRemaining} left
                </p>
              </div>
            </div>
          </div>
        </div>

        {/* 4-Column Event Summary Strip */}
        <div className="mt-6 grid grid-cols-2 lg:grid-cols-4 bg-[#131519] border border-white/10 rounded-xl divide-y lg:divide-y-0 lg:divide-x divide-white/10">
          <div className="p-5 sm:p-6">
            <p className="text-xs text-[#8D929C]">Entry Contribution</p>
            <p className="mt-1.5 font-mono text-xl font-medium text-[#F4F2EE] tabular-nums">
              {party.entryFee === 0 ? 'Free' : `${party.currency}${party.entryFee}`}
            </p>
          </div>
          <div className="p-5 sm:p-6">
            <p className="text-xs text-[#8D929C]">Confirmed Guests</p>
            <p className="mt-1.5 font-mono text-xl font-medium text-[#F4F2EE] tabular-nums">
              {totalConfirmedHeadcount} / {party.maxCapacity}
            </p>
          </div>
          <div className="p-5 sm:p-6">
            <p className="text-xs text-[#8D929C]">Confirmation Rule</p>
            <p className="mt-1.5 text-sm font-medium text-[#F4F2EE]">
              Payment + Host Approval
            </p>
          </div>
          <div className="p-5 sm:p-6">
            <p className="text-xs text-[#8D929C]">Party Organizer</p>
            <p className="mt-1.5 text-sm font-medium text-[#F4F2EE] truncate">
              {party.hostName}
            </p>
          </div>
        </div>
      </section>

      {/* Cafe & Venue Photos Gallery (shown when organizers upload photos) */}
      {cafePhotos.length > 0 && (
        <section id="cafe-photos" className="space-y-5">
          <div className="flex items-end justify-between gap-4 border-b border-white/10 pb-4">
            <div>
              <h2 className="font-display text-2xl font-semibold text-[#F4F2EE]">
                Cafe & Venue Preview
              </h2>
              <p className="text-sm text-[#A1A5AE] mt-1">
                A look inside {party.venue} shared by the hosts.
              </p>
            </div>
            <span className="font-mono text-xs text-[#8D929C] tabular-nums">
              {cafePhotos.length} {cafePhotos.length === 1 ? 'photo' : 'photos'}
            </span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-5">
            {cafePhotos.map((photo) => (
              <button
                key={photo.id}
                type="button"
                onClick={() => setLightboxPhoto(photo)}
                className="group text-left bg-[#131519] border border-white/10 rounded-xl overflow-hidden hover:border-amber-400/50 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400"
              >
                <div className="aspect-[4/3] bg-[#0B0C0E] overflow-hidden">
                  <img
                    src={photo.imageDataUrl}
                    alt={photo.caption || 'Cafe venue photo'}
                    referrerPolicy="no-referrer"
                    className="w-full h-full object-cover group-hover:scale-[1.02] transition-transform duration-200"
                  />
                </div>
                {photo.caption && (
                  <div className="px-4 py-3 border-t border-white/10 flex items-center justify-between gap-2">
                    <p className="text-sm text-[#D6D3CD] truncate">{photo.caption}</p>
                    <Camera className="w-3.5 h-3.5 text-[#8D929C] shrink-0" />
                  </div>
                )}
              </button>
            ))}
          </div>
        </section>
      )}

      {/* Main Two-Column Workspace: Registration & Payment + Who's Coming */}
      <section className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
        {/* Left: Guest Pass, Payment & Registration */}
        <div id="your-pass" className="lg:col-span-7 space-y-6">
          <div className="bg-[#131519] border border-white/10 rounded-xl p-6 sm:p-8 space-y-7">
            <div className="flex flex-wrap items-start justify-between gap-4 border-b border-white/10 pb-5">
              <div>
                <h2 className="font-display text-2xl font-semibold text-[#F4F2EE]">
                  Your Registration & Pass
                </h2>
                <p className="text-sm text-[#A1A5AE] mt-1">
                  Sign in to view payment details, submit your reference, and track live host approval.
                </p>
              </div>
              {user && (
                <div className="flex items-center gap-3 text-xs text-[#A1A5AE]">
                  <span className="truncate max-w-[180px]">{user.email}</span>
                  <button
                    type="button"
                    onClick={onSignOut}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md border border-white/10 text-[#F4F2EE] hover:bg-white/[0.06] transition-colors whitespace-nowrap shrink-0"
                  >
                    <LogOut className="w-3.5 h-3.5" />
                    Sign out
                  </button>
                </div>
              )}
            </div>

            {/* Auth Check — Payment QR & Link are hidden until verified sign-in */}
            {!authReady ? (
              <div className="py-10 text-center text-sm text-[#8D929C]">
                Checking session...
              </div>
            ) : !user ? (
              <div className="bg-[#0E1013] border border-white/10 rounded-lg p-6 sm:p-7 space-y-5">
                <div className="flex items-start gap-3">
                  <Lock className="w-5 h-5 text-amber-400 shrink-0 mt-0.5" />
                  <div className="space-y-1.5">
                    <h3 className="text-base font-semibold text-[#F4F2EE]">
                      Sign in with Google to register & unlock payment details
                    </h3>
                    <p className="text-sm text-[#A1A5AE] leading-relaxed">
                      To keep payment QR codes, payment links, and guest records private, payment instructions are shown only after signing in with your verified Google account.
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  disabled={signingIn}
                  onClick={handleGoogleSignIn}
                  className="inline-flex items-center justify-center gap-2 px-5 py-3 text-sm font-semibold bg-amber-500 text-[#0B0C0E] rounded-lg hover:bg-amber-400 disabled:opacity-60 transition-colors whitespace-nowrap shrink-0"
                >
                  {signingIn ? 'Connecting...' : 'Continue with Google'}
                </button>
                {formError && (
                  <p className="text-sm text-red-400" role="alert">
                    {formError}
                  </p>
                )}
              </div>
            ) : registrationLoading ? (
              <div className="py-10 text-center text-sm text-[#8D929C]">
                Loading your registration status...
              </div>
            ) : (
              <div className="space-y-7">
                {/* Live Registration Status Card */}
                {myRegistration && (
                  <div
                    className={`rounded-lg border p-5 sm:p-6 space-y-4 ${
                      myRegistration.approvalStatus === 'approved'
                        ? 'bg-emerald-950/30 border-emerald-500/35'
                        : myRegistration.approvalStatus === 'denied'
                          ? 'bg-red-950/30 border-red-500/35'
                          : 'bg-[#0E1013] border-amber-500/30'
                    }`}
                  >
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="flex items-start gap-3">
                        {myRegistration.approvalStatus === 'approved' ? (
                          <CheckCircle2 className="w-5 h-5 text-emerald-400 shrink-0 mt-0.5" />
                        ) : myRegistration.approvalStatus === 'denied' ? (
                          <XCircle className="w-5 h-5 text-red-400 shrink-0 mt-0.5" />
                        ) : (
                          <Clock className="w-5 h-5 text-amber-400 shrink-0 mt-0.5" />
                        )}
                        <div className="space-y-1">
                          <h3 className="text-base font-semibold text-[#F4F2EE]">
                            {myRegistration.approvalStatus === 'approved'
                              ? "You're Approved! See you at the party."
                              : myRegistration.approvalStatus === 'denied'
                                ? 'Registration Not Approved'
                                : myRegistration.paymentStatus === 'paid'
                                  ? 'Payment Submitted — Awaiting Host Approval'
                                  : 'Registration Pending Payment'}
                          </h3>
                          <p className="text-sm text-[#B8BCC5]">
                            {myRegistration.approvalStatus === 'approved'
                              ? `Confirmed for ${myRegistration.displayName} (${1 + myRegistration.plusOnes} ${1 + myRegistration.plusOnes === 1 ? 'spot' : 'spots'}). You now appear on the confirmed guest list.`
                              : myRegistration.approvalStatus === 'denied'
                                ? 'The organizer declined this request. Contact the host directly if you think this was an error.'
                                : myRegistration.paymentStatus === 'paid'
                                  ? 'The organizer has received your payment reference and will approve your pass shortly.'
                                  : 'Complete your payment using the QR code or link below, then submit your transaction reference.'}
                          </p>
                        </div>
                      </div>
                      <div className="text-xs font-mono text-[#A1A5AE] tabular-nums">
                        Status: {myRegistration.approvalStatus.toUpperCase()} · Payment: {myRegistration.paymentStatus.toUpperCase()}
                      </div>
                    </div>

                    {myRegistration.organizerNote && (
                      <div className="pt-3 border-t border-white/10 text-sm text-[#D6D3CD]">
                        <span className="text-xs text-[#8D929C] block mb-0.5">Note from Host:</span>
                        {myRegistration.organizerNote}
                      </div>
                    )}

                    {myRegistration.approvalStatus === 'approved' && (
                      <div className="pt-4 border-t border-emerald-500/20 grid grid-cols-1 sm:grid-cols-3 gap-4 text-sm">
                        <div>
                          <span className="text-xs text-[#8D929C] block">Pass Holder</span>
                          <span className="font-medium text-[#F4F2EE]">{myRegistration.displayName}</span>
                        </div>
                        <div>
                          <span className="text-xs text-[#8D929C] block">Confirmed Entry</span>
                          <span className="font-mono font-medium text-[#F4F2EE] tabular-nums">
                            {1 + myRegistration.plusOnes} {1 + myRegistration.plusOnes === 1 ? 'person' : 'people'}
                          </span>
                        </div>
                        <div>
                          <span className="text-xs text-[#8D929C] block">Venue</span>
                          <span className="font-medium text-[#F4F2EE] block">{party.venue}</span>
                          {party.mapLink && isSafeHttpsUrl(party.mapLink) && (
                            <a
                              href={party.mapLink}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="mt-1 inline-flex items-center gap-1 text-xs font-medium text-emerald-400 hover:text-emerald-300 underline underline-offset-4 whitespace-nowrap shrink-0"
                            >
                              Open in Maps
                              <ExternalLink className="w-3 h-3" />
                            </a>
                          )}
                        </div>
                      </div>
                    )}
                  </div>
                )}

                {/* Organizer Payment QR & Link (visible ONLY to verified signed-in guests while pending) */}
                {(!myRegistration || myRegistration.approvalStatus === 'pending') && (
                  <div className="bg-[#0E1013] border border-white/10 rounded-lg p-5 sm:p-6 space-y-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2 text-sm font-semibold text-[#F4F2EE]">
                        <CreditCard className="w-4 h-4 text-amber-400" />
                        <span>Pay Organizer to Confirm Spot</span>
                      </div>
                      <span className="font-mono text-sm font-medium text-amber-400 tabular-nums">
                        Total Due: {party.entryFee === 0 ? 'Free' : `${party.currency}${totalDue}`}
                      </span>
                    </div>

                    {hasPaymentMethod ? (
                      <div className="flex flex-col sm:flex-row gap-6 items-start">
                        {paymentConfig.qrDataUrl && (
                          <div className="bg-white p-3 rounded-lg shrink-0">
                            <img
                              src={paymentConfig.qrDataUrl}
                              alt="Organizer payment QR code"
                              referrerPolicy="no-referrer"
                              className="w-40 h-40 object-contain"
                            />
                          </div>
                        )}
                        <div className="space-y-4 flex-1">
                          {paymentConfig.instructions && (
                            <p className="text-sm text-[#A1A5AE] leading-relaxed">
                              {paymentConfig.instructions}
                            </p>
                          )}

                          <div className="flex flex-wrap items-center gap-3">
                            {paymentConfig.paymentLink && isSafePaymentUrl(paymentConfig.paymentLink) && (
                              <a
                                href={paymentConfig.paymentLink}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex items-center gap-2 px-4 py-2.5 text-sm font-medium bg-white text-[#0B0C0E] rounded-lg hover:bg-neutral-200 transition-colors whitespace-nowrap shrink-0"
                              >
                                <ExternalLink className="w-4 h-4" />
                                Open Payment Link
                              </a>
                            )}

                            {paymentConfig.upiId && (
                              <button
                                type="button"
                                onClick={handleCopyUpi}
                                className="inline-flex items-center gap-2 px-4 py-2.5 text-sm font-mono bg-white/[0.05] border border-white/10 text-[#F4F2EE] rounded-lg hover:bg-white/[0.09] transition-colors whitespace-nowrap shrink-0"
                              >
                                {copiedUpi ? (
                                  <>
                                    <Check className="w-4 h-4 text-emerald-400" />
                                    Copied
                                  </>
                                ) : (
                                  <>
                                    <Copy className="w-4 h-4 text-[#A1A5AE]" />
                                    {paymentConfig.upiId}
                                  </>
                                )}
                              </button>
                            )}
                          </div>
                        </div>
                      </div>
                    ) : (
                      <p className="text-sm text-[#8D929C]">
                        The host has not uploaded a payment QR code or link yet. You can still submit your registration request below.
                      </p>
                    )}
                  </div>
                )}

                {/* Registration / Payment Reference Form */}
                {(!myRegistration || myRegistration.approvalStatus === 'pending') && (
                  <form onSubmit={handleSubmitRegistration} className="space-y-5">
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                      <div>
                        <label htmlFor="guest-name" className="block text-xs font-medium text-[#A1A5AE] mb-1.5">
                          Full Name
                        </label>
                        <input
                          id="guest-name"
                          type="text"
                          required
                          maxLength={VALIDATION_LIMITS.GUEST_NAME_MAX}
                          value={displayName}
                          onChange={(e) => setDisplayName(e.target.value)}
                          placeholder="Your name on the guest list"
                          className="w-full px-3.5 py-2.5 text-sm bg-[#0B0C0E] border border-white/12 rounded-lg text-[#F4F2EE] placeholder:text-[#5E636E] focus:outline-none focus:border-amber-400"
                        />
                      </div>

                      <div>
                        <label htmlFor="guest-phone" className="block text-xs font-medium text-[#A1A5AE] mb-1.5">
                          Phone / WhatsApp (Optional)
                        </label>
                        <input
                          id="guest-phone"
                          type="tel"
                          maxLength={VALIDATION_LIMITS.GUEST_PHONE_MAX}
                          value={phone}
                          onChange={(e) => setPhone(e.target.value)}
                          placeholder="+91 98765 43210"
                          className="w-full px-3.5 py-2.5 text-sm bg-[#0B0C0E] border border-white/12 rounded-lg text-[#F4F2EE] placeholder:text-[#5E636E] focus:outline-none focus:border-amber-400"
                        />
                      </div>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                      <div>
                        <label htmlFor="guest-plus-ones" className="block text-xs font-medium text-[#A1A5AE] mb-1.5">
                          Additional Guests (+1s)
                        </label>
                        <select
                          id="guest-plus-ones"
                          value={plusOnes}
                          onChange={(e) => setPlusOnes(Number(e.target.value))}
                          className="w-full px-3.5 py-2.5 text-sm bg-[#0B0C0E] border border-white/12 rounded-lg text-[#F4F2EE] focus:outline-none focus:border-amber-400"
                        >
                          {[0, 1, 2, 3, 4, 5].map((count) => (
                            <option key={count} value={count}>
                              {count === 0 ? 'Just me (1 spot)' : `+${count} guest${count > 1 ? 's' : ''} (${1 + count} spots)`}
                            </option>
                          ))}
                        </select>
                      </div>

                      <div>
                        <label htmlFor="guest-note" className="block text-xs font-medium text-[#A1A5AE] mb-1.5">
                          Short Note (Optional)
                        </label>
                        <input
                          id="guest-note"
                          type="text"
                          maxLength={VALIDATION_LIMITS.GUEST_NOTE_MAX}
                          value={note}
                          onChange={(e) => setNote(e.target.value)}
                          placeholder="Bringing vinyls, arriving around 9 PM"
                          className="w-full px-3.5 py-2.5 text-sm bg-[#0B0C0E] border border-white/12 rounded-lg text-[#F4F2EE] placeholder:text-[#5E636E] focus:outline-none focus:border-amber-400"
                        />
                      </div>
                    </div>

                    <div className="space-y-3 pt-2 border-t border-white/10">
                      <span className="block text-xs font-medium text-[#A1A5AE]">Payment Status</span>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 p-1 bg-[#0B0C0E] border border-white/10 rounded-lg">
                        <button
                          type="button"
                          onClick={() => setPaymentStatus('paid')}
                          className={`px-3.5 py-2 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                            paymentStatus === 'paid'
                              ? 'bg-amber-500 text-[#0B0C0E] font-semibold'
                              : 'text-[#A1A5AE] hover:text-[#F4F2EE]'
                          }`}
                        >
                          I Have Paid — Submit Reference
                        </button>
                        <button
                          type="button"
                          onClick={() => setPaymentStatus('pending')}
                          className={`px-3.5 py-2 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                            paymentStatus === 'pending'
                              ? 'bg-white/12 text-[#F4F2EE] font-semibold'
                              : 'text-[#A1A5AE] hover:text-[#F4F2EE]'
                          }`}
                        >
                          Request Spot Now, Pay Shortly
                        </button>
                      </div>

                      {paymentStatus === 'paid' && (
                        <div>
                          <label htmlFor="payment-ref" className="block text-xs font-medium text-[#A1A5AE] mb-1.5">
                            Transaction ID / UTR / Payment Reference
                          </label>
                          <input
                            id="payment-ref"
                            type="text"
                            required={paymentStatus === 'paid'}
                            maxLength={VALIDATION_LIMITS.PAYMENT_REF_MAX}
                            value={paymentRef}
                            onChange={(e) => setPaymentRef(e.target.value)}
                            placeholder="e.g. UTR 432910884921 or Paid via Venmo"
                            className="w-full px-3.5 py-2.5 text-sm font-mono bg-[#0B0C0E] border border-white/12 rounded-lg text-[#F4F2EE] placeholder:text-[#5E636E] focus:outline-none focus:border-amber-400"
                          />
                        </div>
                      )}
                    </div>

                    {formError && (
                      <p className="text-sm text-red-400" role="alert">
                        {formError}
                      </p>
                    )}
                    {formSuccess && (
                      <p className="text-sm text-emerald-400" role="status">
                        {formSuccess}
                      </p>
                    )}

                    <div className="pt-2">
                      <button
                        type="submit"
                        disabled={submitting}
                        className="inline-flex items-center justify-center px-6 py-3 text-sm font-semibold bg-amber-500 text-[#0B0C0E] rounded-lg hover:bg-amber-400 disabled:opacity-60 transition-colors whitespace-nowrap shrink-0"
                      >
                        {submitting
                          ? 'Saving...'
                          : myRegistration
                            ? 'Update Registration & Payment'
                            : 'Submit Registration'}
                      </button>
                    </div>
                  </form>
                )}
              </div>
            )}
          </div>
        </div>

        {/* Right: Who's Coming (Confirmed Guests Only) */}
        <aside id="guest-list" className="lg:col-span-5 space-y-6">
          <div className="bg-[#131519] border border-white/10 rounded-xl overflow-hidden">
            <div className="relative h-36 bg-[#0E1013] border-b border-white/10">
              {!loungeImgFailed ? (
                <img
                  src={LOUNGE_IMAGE_URL}
                  alt="Evening social lounge bar setting"
                  referrerPolicy="no-referrer"
                  onError={() => setLoungeImgFailed(true)}
                  className="w-full h-full object-cover"
                />
              ) : (
                <div className="w-full h-full bg-gradient-to-r from-[#1A1D24] to-[#111318]" />
              )}
              <div className="absolute inset-0 bg-gradient-to-t from-[#131519] via-[#131519]/45 to-transparent" />
              <div className="absolute bottom-4 left-6 right-6 flex items-end justify-between">
                <h2 className="font-display text-xl font-semibold text-[#F4F2EE]">
                  Who's Coming
                </h2>
                <span className="font-mono text-xs text-amber-400 tabular-nums">
                  {totalConfirmedHeadcount} Confirmed
                </span>
              </div>
            </div>

            <div className="p-6 space-y-5">
              <div className="relative">
                <Search className="w-4 h-4 text-[#8D929C] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="search"
                  value={guestSearch}
                  onChange={(e) => setGuestSearch(e.target.value)}
                  placeholder="Find a friend on the list..."
                  aria-label="Search confirmed guests"
                  className="w-full pl-10 pr-3.5 py-2.5 text-sm bg-[#0B0C0E] border border-white/10 rounded-lg text-[#F4F2EE] placeholder:text-[#5E636E] focus:outline-none focus:border-amber-400"
                />
              </div>

              {filteredGuests.length === 0 ? (
                <div className="py-10 text-center space-y-2 border border-dashed border-white/10 rounded-lg px-4">
                  <Users className="w-6 h-6 text-[#8D929C] mx-auto" />
                  <p className="text-sm font-medium text-[#D6D3CD]">
                    {guestSearch ? 'No confirmed guests match your search' : 'No confirmed guests yet'}
                  </p>
                  <p className="text-xs text-[#8D929C] leading-relaxed">
                    Guests appear here only after payment is received and the organizer approves their entry.
                  </p>
                </div>
              ) : (
                <ul className="divide-y divide-white/10">
                  {filteredGuests.map((guest) => {
                    const initials = guest.displayName
                      .split(/\s+/)
                      .slice(0, 2)
                      .map((p) => p[0]?.toUpperCase() || '')
                      .join('');
                    return (
                      <li key={guest.id} className="py-3.5 first:pt-0 last:pb-0 flex items-start justify-between gap-3">
                        <div className="flex items-start gap-3 min-w-0">
                          <div className="w-9 h-9 rounded-lg bg-white/[0.06] border border-white/10 flex items-center justify-center text-xs font-semibold text-amber-300 shrink-0">
                            {initials || 'G'}
                          </div>
                          <div className="min-w-0">
                            <p className="text-sm font-medium text-[#F4F2EE] truncate">
                              {guest.displayName}
                            </p>
                            {guest.note && (
                              <p className="text-xs text-[#8D929C] mt-0.5 line-clamp-2">
                                {guest.note}
                              </p>
                            )}
                          </div>
                        </div>
                        <div className="text-right shrink-0">
                          <span className="font-mono text-xs text-[#A1A5AE] tabular-nums">
                            {guest.plusOnes > 0 ? `+${guest.plusOnes} guest${guest.plusOnes > 1 ? 's' : ''}` : 'Confirmed'}
                          </span>
                        </div>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          </div>
        </aside>
      </section>

      {/* Lightbox Modal for Cafe Photos */}
      {lightboxPhoto && (
        <div
          className="fixed inset-0 z-50 bg-black/85 backdrop-blur-sm flex items-center justify-center p-4 sm:p-8"
          onClick={() => setLightboxPhoto(null)}
          role="dialog"
          aria-modal="true"
          aria-label={lightboxPhoto.caption || 'Cafe photo preview'}
        >
          <div
            className="max-w-3xl w-full bg-[#131519] border border-white/15 rounded-xl overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between px-5 py-3.5 border-b border-white/10">
              <p className="text-sm font-medium text-[#F4F2EE] truncate">
                {lightboxPhoto.caption || party.venue}
              </p>
              <button
                type="button"
                onClick={() => setLightboxPhoto(null)}
                aria-label="Close photo preview"
                className="p-1.5 text-[#A1A5AE] hover:text-[#F4F2EE] rounded-md"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="bg-[#0B0C0E] max-h-[75vh] flex items-center justify-center">
              <img
                src={lightboxPhoto.imageDataUrl}
                alt={lightboxPhoto.caption || 'Cafe photo'}
                referrerPolicy="no-referrer"
                className="max-h-[75vh] w-auto object-contain"
              />
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
