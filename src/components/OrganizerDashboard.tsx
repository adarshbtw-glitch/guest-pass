import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { User } from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  limit,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  writeBatch,
} from 'firebase/firestore';
import {
  Camera,
  Check,
  CheckCircle2,
  Clock,
  KeyRound,
  Lock,
  QrCode,
  Search,
  Settings,
  ShieldCheck,
  Trash2,
  Upload,
  UserPlus,
  Users,
  XCircle,
} from 'lucide-react';
import { db, handleFirestoreError, OperationType } from '../firebase';
import type {
  ApprovalStatus,
  CafePhoto,
  CoOrganizerInfo,
  GuestRegistration,
  OrganizerRole,
  PartyDetails,
  PartyPaymentConfig,
} from '../types';
import {
  compressCafePhotoFile,
  compressQrImageFile,
  isSafeHttpsUrl,
  isSafePaymentUrl,
  isValidQrDataUrl,
  sanitizeText,
  VALIDATION_LIMITS,
} from '../validation';

interface OrganizerDashboardProps {
  user: User | null;
  authReady: boolean;
  party: PartyDetails;
  paymentConfig: PartyPaymentConfig;
  cafePhotos: CafePhoto[];
  onSignIn: () => Promise<void>;
  onSignOut: () => Promise<void>;
  onBackToGuest: () => void;
}

type OrganizerTab = 'approvals' | 'payment' | 'photos' | 'settings' | 'security';
type RegFilter = 'all' | 'paid' | 'pending' | 'approved' | 'denied';

export const OrganizerDashboard: React.FC<OrganizerDashboardProps> = ({
  user,
  authReady,
  party,
  paymentConfig,
  cafePhotos,
  onSignIn,
  onSignOut,
  onBackToGuest,
}) => {
  // Two-stage backend-verified organizer tokens (held strictly in React memory)
  const [statusLoading, setStatusLoading] = useState(true);
  const [passwordConfigured, setPasswordConfigured] = useState(false);
  const [challengeToken, setChallengeToken] = useState<string | null>(null);
  const [sessionToken, setSessionToken] = useState<string | null>(null);
  const [organizerRole, setOrganizerRole] = useState<OrganizerRole | null>(null);
  const [canChangePassword, setCanChangePassword] = useState(false);

  const [organizerNameInput, setOrganizerNameInput] = useState('');
  const [passwordInput, setPasswordInput] = useState('');
  const [confirmPasswordInput, setConfirmPasswordInput] = useState('');
  const [authError, setAuthError] = useState('');
  const [authBusy, setAuthBusy] = useState(false);
  const [verifyingGoogle, setVerifyingGoogle] = useState(false);

  // Dashboard state
  const [activeTab, setActiveTab] = useState<OrganizerTab>('approvals');
  const [registrations, setRegistrations] = useState<GuestRegistration[]>([]);
  const [regsLoading, setRegsLoading] = useState(true);
  const [regFilter, setRegFilter] = useState<RegFilter>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [updatingId, setUpdatingId] = useState<string | null>(null);
  const [deletingConfirmId, setDeletingConfirmId] = useState<string | null>(null);
  const [editingNoteId, setEditingNoteId] = useState<string | null>(null);
  const [noteDraft, setNoteDraft] = useState('');
  const [actionFeedback, setActionFeedback] = useState('');

  // Payment QR & Link form state
  const [qrDataUrl, setQrDataUrl] = useState(paymentConfig.qrDataUrl);
  const [paymentLink, setPaymentLink] = useState(paymentConfig.paymentLink);
  const [upiId, setUpiId] = useState(paymentConfig.upiId);
  const [instructions, setInstructions] = useState(paymentConfig.instructions);
  const [paymentSaving, setPaymentSaving] = useState(false);
  const [paymentMsg, setPaymentMsg] = useState('');
  const [paymentErr, setPaymentErr] = useState('');
  const qrFileInputRef = useRef<HTMLInputElement | null>(null);

  // Cafe Photos upload state
  const [photoCaption, setPhotoCaption] = useState('');
  const [photoUploading, setPhotoUploading] = useState(false);
  const [photoMsg, setPhotoMsg] = useState('');
  const [photoErr, setPhotoErr] = useState('');
  const cafePhotoInputRef = useRef<HTMLInputElement | null>(null);

  // Party Settings form state
  const [title, setTitle] = useState(party.title);
  const [subtitle, setSubtitle] = useState(party.subtitle);
  const [dateLabel, setDateLabel] = useState(party.dateLabel);
  const [timeLabel, setTimeLabel] = useState(party.timeLabel);
  const [venue, setVenue] = useState(party.venue);
  const [mapLink, setMapLink] = useState(party.mapLink);
  const [entryFee, setEntryFee] = useState(String(party.entryFee));
  const [currency, setCurrency] = useState(party.currency);
  const [maxCapacity, setMaxCapacity] = useState(String(party.maxCapacity));
  const [hostName, setHostName] = useState(party.hostName);
  const [dressCode, setDressCode] = useState(party.dressCode);
  const [settingsSaving, setSettingsSaving] = useState(false);
  const [settingsMsg, setSettingsMsg] = useState('');
  const [settingsErr, setSettingsErr] = useState('');

  // Co-organizer & Password state
  const [coOrganizer, setCoOrganizer] = useState<CoOrganizerInfo | null>(null);
  const [coOrgManagedByEnv, setCoOrgManagedByEnv] = useState(false);
  const [coNameInput, setCoNameInput] = useState('');
  const [coEmailInput, setCoEmailInput] = useState('');
  const [coPasswordInput, setCoPasswordInput] = useState('');
  const [coSaving, setCoSaving] = useState(false);
  const [coMsg, setCoMsg] = useState('');
  const [coErr, setCoErr] = useState('');

  const [currentPw, setCurrentPw] = useState('');
  const [newPw, setNewPw] = useState('');
  const [pwChangeMsg, setPwChangeMsg] = useState('');
  const [pwChangeErr, setPwChangeErr] = useState('');

  useEffect(() => {
    setQrDataUrl(paymentConfig.qrDataUrl);
    setPaymentLink(paymentConfig.paymentLink);
    setUpiId(paymentConfig.upiId);
    setInstructions(paymentConfig.instructions);
  }, [paymentConfig]);

  useEffect(() => {
    setTitle(party.title);
    setSubtitle(party.subtitle);
    setDateLabel(party.dateLabel);
    setTimeLabel(party.timeLabel);
    setVenue(party.venue);
    setMapLink(party.mapLink);
    setEntryFee(String(party.entryFee));
    setCurrency(party.currency);
    setMaxCapacity(String(party.maxCapacity));
    setHostName(party.hostName);
    setDressCode(party.dressCode);
  }, [party]);

  // Check if organizer password has been configured (without revealing emails or sources)
  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const res = await fetch('/api/organizer/status');
        if (!res.ok) throw new Error('Unable to check console status.');
        const data = (await res.json()) as { configured: boolean };
        if (active) {
          setPasswordConfigured(data.configured);
        }
      } catch (err) {
        if (active) {
          setAuthError(err instanceof Error ? err.message : 'Unable to reach organizer auth service.');
        }
      } finally {
        if (active) setStatusLoading(false);
      }
    })();
    return () => {
      active = false;
    };
  }, []);

  // Step 2: Whenever we have a password challengeToken AND a signed-in Google user, verify ID token on backend
  const authorizeWithBackend = useCallback(
    async (firebaseUser: User, activeChallenge: string) => {
      setVerifyingGoogle(true);
      setAuthError('');
      try {
        const idToken = await firebaseUser.getIdToken();
        const res = await fetch('/api/organizer/authorize', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${activeChallenge}`,
          },
          body: JSON.stringify({ idToken }),
        });
        const data = (await res.json()) as {
          sessionToken?: string;
          role?: OrganizerRole;
          canChangePassword?: boolean;
          error?: string;
        };
        if (!res.ok || !data.sessionToken || !data.role) {
          setSessionToken(null);
          setOrganizerRole(null);
          setAuthError(data.error || 'Access denied.');
          return;
        }
        setSessionToken(data.sessionToken);
        setOrganizerRole(data.role);
        setCanChangePassword(Boolean(data.canChangePassword));
      } catch {
        setAuthError('Unable to verify organizer session with server.');
      } finally {
        setVerifyingGoogle(false);
      }
    },
    []
  );

  useEffect(() => {
    if (!authReady) return;
    if (!user) {
      setSessionToken(null);
      setOrganizerRole(null);
      return;
    }
    if (challengeToken && !sessionToken) {
      authorizeWithBackend(user, challengeToken);
    }
  }, [authReady, user, challengeToken, sessionToken, authorizeWithBackend]);

  // Load Co-Organizer status from backend once authenticated
  useEffect(() => {
    if (!sessionToken) return;
    let active = true;
    (async () => {
      try {
        const res = await fetch('/api/organizer/co-organizer', {
          headers: { Authorization: `Bearer ${sessionToken}` },
        });
        if (!res.ok) return;
        const data = (await res.json()) as {
          coOrganizer: CoOrganizerInfo | null;
          managedByEnv: boolean;
        };
        if (active) {
          setCoOrganizer(data.coOrganizer);
          setCoOrgManagedByEnv(data.managedByEnv);
          if (data.coOrganizer) {
            setCoNameInput(data.coOrganizer.name);
            setCoEmailInput(data.coOrganizer.email);
          }
        }
      } catch {
        // Ignore transient fetch error
      }
    })();
    return () => {
      active = false;
    };
  }, [sessionToken]);

  // Live listener for all guest registrations (strictly gated on backend sessionToken)
  useEffect(() => {
    if (!authReady || !sessionToken || !user) {
      setRegistrations([]);
      setRegsLoading(false);
      return;
    }

    setRegsLoading(true);
    const path = 'registrations';
    const q = query(collection(db, path), orderBy('createdAt', 'desc'), limit(200));
    const unsubscribe = onSnapshot(
      q,
      (snap) => {
        const items: GuestRegistration[] = snap.docs.map((d) => {
          const data = d.data();
          return {
            id: d.id,
            uid: String(data.uid || d.id),
            displayName: String(data.displayName || ''),
            email: String(data.email || ''),
            phone: String(data.phone || ''),
            plusOnes: Number(data.plusOnes || 0),
            note: String(data.note || ''),
            paymentStatus: data.paymentStatus === 'paid' ? 'paid' : 'pending',
            paymentRef: String(data.paymentRef || ''),
            approvalStatus:
              data.approvalStatus === 'approved' || data.approvalStatus === 'denied'
                ? data.approvalStatus
                : 'pending',
            organizerNote: String(data.organizerNote || ''),
            createdAt: data.createdAt,
            updatedAt: data.updatedAt,
          };
        });
        setRegistrations(items);
        setRegsLoading(false);
      },
      (error) => {
        setRegsLoading(false);
        handleFirestoreError(error, OperationType.LIST, path);
      }
    );

    return unsubscribe;
  }, [authReady, sessionToken, user]);

  const metrics = useMemo(() => {
    let confirmedHeadcount = 0;
    let paidAwaiting = 0;
    let pendingPayment = 0;
    let verifiedCollected = 0;

    for (const r of registrations) {
      const spots = 1 + (r.plusOnes || 0);
      if (r.approvalStatus === 'approved') {
        confirmedHeadcount += spots;
        verifiedCollected += spots * party.entryFee;
      } else if (r.approvalStatus === 'pending') {
        if (r.paymentStatus === 'paid') paidAwaiting += 1;
        else pendingPayment += 1;
      }
    }
    return { confirmedHeadcount, paidAwaiting, pendingPayment, verifiedCollected };
  }, [registrations, party.entryFee]);

  const filteredRegistrations = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return registrations.filter((r) => {
      if (regFilter === 'paid' && !(r.approvalStatus === 'pending' && r.paymentStatus === 'paid')) return false;
      if (regFilter === 'pending' && !(r.approvalStatus === 'pending' && r.paymentStatus === 'pending')) return false;
      if (regFilter === 'approved' && r.approvalStatus !== 'approved') return false;
      if (regFilter === 'denied' && r.approvalStatus !== 'denied') return false;
      if (!q) return true;
      return (
        r.displayName.toLowerCase().includes(q) ||
        r.email.toLowerCase().includes(q) ||
        r.phone.toLowerCase().includes(q) ||
        r.paymentRef.toLowerCase().includes(q)
      );
    });
  }, [registrations, regFilter, searchQuery]);

  const handleLockConsole = () => {
    setChallengeToken(null);
    setSessionToken(null);
    setOrganizerRole(null);
    setAuthError('');
  };

  const handleSetupPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthError('');
    if (passwordInput.length < 4) {
      setAuthError('Please choose a password of at least 4 characters.');
      return;
    }
    if (passwordInput !== confirmPasswordInput) {
      setAuthError('Passwords do not match.');
      return;
    }

    setAuthBusy(true);
    try {
      const res = await fetch('/api/organizer/setup', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password: passwordInput }),
      });
      const data = (await res.json()) as { challengeToken?: string; error?: string };
      if (!res.ok || !data.challengeToken) {
        setAuthError(data.error || 'Could not create organizer password.');
        return;
      }
      setChallengeToken(data.challengeToken);
      setPasswordConfigured(true);
      setPasswordInput('');
      setConfirmPasswordInput('');
    } catch {
      setAuthError('Network error while setting up organizer password.');
    } finally {
      setAuthBusy(false);
    }
  };

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthError('');
    if (!passwordInput) {
      setAuthError('Enter your organizer password.');
      return;
    }

    setAuthBusy(true);
    try {
      const res = await fetch('/api/organizer/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: organizerNameInput, password: passwordInput }),
      });
      const data = (await res.json()) as { challengeToken?: string; error?: string };
      if (!res.ok || !data.challengeToken) {
        setAuthError(data.error || 'Invalid credentials.');
        return;
      }
      setChallengeToken(data.challengeToken);
      setPasswordInput('');
      setOrganizerNameInput('');
    } catch {
      setAuthError('Network error while verifying organizer password.');
    } finally {
      setAuthBusy(false);
    }
  };

  const handleApprovalToggle = async (reg: GuestRegistration, nextStatus: ApprovalStatus) => {
    if (reg.approvalStatus === nextStatus) return;
    setUpdatingId(reg.id);
    setActionFeedback('');

    try {
      const batch = writeBatch(db);
      const regRef = doc(db, 'registrations', reg.id);
      const confirmedRef = doc(db, 'confirmed_guests', reg.id);
      const detailsRef = doc(db, 'party', 'details');

      const regUpdate: Record<string, unknown> = {
        approvalStatus: nextStatus,
        updatedAt: serverTimestamp(),
      };
      if (nextStatus === 'approved') {
        regUpdate.paymentStatus = 'paid';
      }
      batch.update(regRef, regUpdate);

      if (nextStatus === 'approved') {
        batch.set(confirmedRef, {
          displayName: sanitizeText(reg.displayName, VALIDATION_LIMITS.GUEST_NAME_MAX),
          plusOnes: reg.plusOnes,
          note: sanitizeText(reg.note, VALIDATION_LIMITS.CONFIRMED_NOTE_MAX),
          status: 'confirmed',
          confirmedAt: serverTimestamp(),
        });
      } else {
        batch.delete(confirmedRef);
      }

      const nextHeadcount = registrations.reduce((sum, item) => {
        const effectiveStatus = item.id === reg.id ? nextStatus : item.approvalStatus;
        if (effectiveStatus === 'approved') {
          return sum + 1 + (item.plusOnes || 0);
        }
        return sum;
      }, 0);

      batch.set(detailsRef, {
        title: sanitizeText(party.title, VALIDATION_LIMITS.PARTY_TITLE_MAX),
        subtitle: sanitizeText(party.subtitle, VALIDATION_LIMITS.PARTY_SUBTITLE_MAX),
        dateLabel: sanitizeText(party.dateLabel, VALIDATION_LIMITS.PARTY_DATE_MAX),
        timeLabel: sanitizeText(party.timeLabel, VALIDATION_LIMITS.PARTY_TIME_MAX),
        venue: sanitizeText(party.venue, VALIDATION_LIMITS.PARTY_VENUE_MAX),
        mapLink: sanitizeText(party.mapLink, VALIDATION_LIMITS.MAP_LINK_MAX),
        entryFee: party.entryFee,
        currency: sanitizeText(party.currency, VALIDATION_LIMITS.PARTY_CURRENCY_MAX),
        maxCapacity: party.maxCapacity,
        confirmedHeadcount: nextHeadcount,
        hostName: sanitizeText(party.hostName, VALIDATION_LIMITS.PARTY_HOST_MAX),
        dressCode: sanitizeText(party.dressCode, VALIDATION_LIMITS.PARTY_DRESS_MAX),
        updatedAt: serverTimestamp(),
      });

      await batch.commit();
      setActionFeedback(
        nextStatus === 'approved'
          ? `${reg.displayName} approved and added to the confirmed guest list.`
          : `${reg.displayName} moved to denied.`
      );
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, `registrations/${reg.id}`);
    } finally {
      setUpdatingId(null);
    }
  };

  const handleSaveNote = async (reg: GuestRegistration) => {
    setUpdatingId(reg.id);
    try {
      const batch = writeBatch(db);
      batch.update(doc(db, 'registrations', reg.id), {
        organizerNote: sanitizeText(noteDraft, VALIDATION_LIMITS.ORGANIZER_NOTE_MAX),
        updatedAt: serverTimestamp(),
      });
      await batch.commit();
      setEditingNoteId(null);
      setNoteDraft('');
      setActionFeedback(`Updated note for ${reg.displayName}.`);
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, `registrations/${reg.id}`);
    } finally {
      setUpdatingId(null);
    }
  };

  const handleDeleteRegistration = async (reg: GuestRegistration) => {
    setUpdatingId(reg.id);
    try {
      const batch = writeBatch(db);
      batch.delete(doc(db, 'registrations', reg.id));
      batch.delete(doc(db, 'confirmed_guests', reg.id));

      const nextHeadcount = registrations.reduce((sum, item) => {
        if (item.id !== reg.id && item.approvalStatus === 'approved') {
          return sum + 1 + (item.plusOnes || 0);
        }
        return sum;
      }, 0);

      batch.set(doc(db, 'party', 'details'), {
        title: sanitizeText(party.title, VALIDATION_LIMITS.PARTY_TITLE_MAX),
        subtitle: sanitizeText(party.subtitle, VALIDATION_LIMITS.PARTY_SUBTITLE_MAX),
        dateLabel: sanitizeText(party.dateLabel, VALIDATION_LIMITS.PARTY_DATE_MAX),
        timeLabel: sanitizeText(party.timeLabel, VALIDATION_LIMITS.PARTY_TIME_MAX),
        venue: sanitizeText(party.venue, VALIDATION_LIMITS.PARTY_VENUE_MAX),
        mapLink: sanitizeText(party.mapLink, VALIDATION_LIMITS.MAP_LINK_MAX),
        entryFee: party.entryFee,
        currency: sanitizeText(party.currency, VALIDATION_LIMITS.PARTY_CURRENCY_MAX),
        maxCapacity: party.maxCapacity,
        confirmedHeadcount: nextHeadcount,
        hostName: sanitizeText(party.hostName, VALIDATION_LIMITS.PARTY_HOST_MAX),
        dressCode: sanitizeText(party.dressCode, VALIDATION_LIMITS.PARTY_DRESS_MAX),
        updatedAt: serverTimestamp(),
      });

      await batch.commit();
      setDeletingConfirmId(null);
      setActionFeedback(`Removed ${reg.displayName} from registrations.`);
    } catch (error) {
      handleFirestoreError(error, OperationType.DELETE, `registrations/${reg.id}`);
    } finally {
      setUpdatingId(null);
    }
  };

  const handleQrFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setPaymentErr('');
    setPaymentMsg('');
    try {
      const compressed = await compressQrImageFile(file);
      setQrDataUrl(compressed);
      setPaymentMsg('QR image loaded. Click Save Payment Settings to publish it.');
    } catch (err) {
      setPaymentErr(err instanceof Error ? err.message : 'Unable to process QR image.');
    }
    if (qrFileInputRef.current) qrFileInputRef.current.value = '';
  };

  const handleSavePaymentConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    setPaymentErr('');
    setPaymentMsg('');

    const cleanLink = sanitizeText(paymentLink, VALIDATION_LIMITS.PAYMENT_LINK_MAX);
    const cleanUpi = sanitizeText(upiId, VALIDATION_LIMITS.UPI_ID_MAX);
    const cleanInstr = sanitizeText(instructions, VALIDATION_LIMITS.PAYMENT_INSTRUCTIONS_MAX);

    if (!isSafePaymentUrl(cleanLink)) {
      setPaymentErr('Payment link must start with https:// or upi:// (or leave blank).');
      return;
    }
    if (!isValidQrDataUrl(qrDataUrl)) {
      setPaymentErr('Uploaded QR image exceeds allowed size or format.');
      return;
    }

    setPaymentSaving(true);
    try {
      await setDoc(doc(db, 'party', 'payment'), {
        paymentLink: cleanLink,
        upiId: cleanUpi,
        instructions: cleanInstr,
        qrDataUrl,
        updatedAt: serverTimestamp(),
      });
      setPaymentMsg('Payment QR and link saved for signed-in guests.');
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, 'party/payment');
    } finally {
      setPaymentSaving(false);
    }
  };

  const handleCafePhotoUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !user) return;
    setPhotoErr('');
    setPhotoMsg('');

    if (cafePhotos.length >= VALIDATION_LIMITS.CAFE_PHOTO_MAX_COUNT) {
      setPhotoErr(`Maximum ${VALIDATION_LIMITS.CAFE_PHOTO_MAX_COUNT} cafe photos allowed. Delete one to add another.`);
      return;
    }

    setPhotoUploading(true);
    const photoId = `photo_${Date.now()}`;
    try {
      const imageDataUrl = await compressCafePhotoFile(file);
      const nextSortOrder =
        cafePhotos.length > 0
          ? Math.min(20, Math.max(...cafePhotos.map((p) => p.sortOrder)) + 1)
          : 0;
      await setDoc(doc(db, 'cafe_photos', photoId), {
        caption: sanitizeText(photoCaption, VALIDATION_LIMITS.CAFE_PHOTO_CAPTION_MAX),
        imageDataUrl,
        sortOrder: nextSortOrder,
        uploadedBy: user.uid,
        createdAt: serverTimestamp(),
      });
      setPhotoCaption('');
      setPhotoMsg('Cafe photo uploaded and published to the Guest Portal.');
    } catch (error) {
      if (error instanceof Error && !error.message.includes('Missing or insufficient permissions')) {
        setPhotoErr(error.message);
      } else {
        handleFirestoreError(error, OperationType.CREATE, `cafe_photos/${photoId}`);
      }
    } finally {
      setPhotoUploading(false);
      if (cafePhotoInputRef.current) cafePhotoInputRef.current.value = '';
    }
  };

  const handleDeleteCafePhoto = async (photo: CafePhoto) => {
    setPhotoErr('');
    setPhotoMsg('');
    try {
      await deleteDoc(doc(db, 'cafe_photos', photo.id));
      setPhotoMsg('Cafe photo removed.');
    } catch (error) {
      handleFirestoreError(error, OperationType.DELETE, `cafe_photos/${photo.id}`);
    }
  };

  const handleSavePartyDetails = async (e: React.FormEvent) => {
    e.preventDefault();
    setSettingsErr('');
    setSettingsMsg('');

    const cleanTitle = sanitizeText(title, VALIDATION_LIMITS.PARTY_TITLE_MAX);
    const cleanVenue = sanitizeText(venue, VALIDATION_LIMITS.PARTY_VENUE_MAX);
    const cleanMapLink = sanitizeText(mapLink, VALIDATION_LIMITS.MAP_LINK_MAX);
    const cleanDate = sanitizeText(dateLabel, VALIDATION_LIMITS.PARTY_DATE_MAX);
    const cleanTime = sanitizeText(timeLabel, VALIDATION_LIMITS.PARTY_TIME_MAX);
    const cleanHost = sanitizeText(hostName, VALIDATION_LIMITS.PARTY_HOST_MAX);
    const parsedFee = Math.max(0, Math.min(VALIDATION_LIMITS.PARTY_FEE_MAX, Number(entryFee) || 0));
    const parsedCap = Math.max(
      VALIDATION_LIMITS.PARTY_CAPACITY_MIN,
      Math.min(VALIDATION_LIMITS.PARTY_CAPACITY_MAX, Math.floor(Number(maxCapacity) || 1))
    );

    if (!cleanTitle || !cleanVenue || !cleanDate || !cleanTime || !cleanHost) {
      setSettingsErr('Title, Date, Time, Venue, and Host Name are required.');
      return;
    }

    if (!isSafeHttpsUrl(cleanMapLink)) {
      setSettingsErr('Venue map link must start with https:// (or leave blank).');
      return;
    }

    setSettingsSaving(true);
    try {
      await setDoc(doc(db, 'party', 'details'), {
        title: cleanTitle,
        subtitle: sanitizeText(subtitle, VALIDATION_LIMITS.PARTY_SUBTITLE_MAX),
        dateLabel: cleanDate,
        timeLabel: cleanTime,
        venue: cleanVenue,
        mapLink: cleanMapLink,
        entryFee: parsedFee,
        currency: sanitizeText(currency || '₹', VALIDATION_LIMITS.PARTY_CURRENCY_MAX),
        maxCapacity: parsedCap,
        confirmedHeadcount: metrics.confirmedHeadcount,
        hostName: cleanHost,
        dressCode: sanitizeText(dressCode, VALIDATION_LIMITS.PARTY_DRESS_MAX),
        updatedAt: serverTimestamp(),
      });
      setSettingsMsg('Party details updated across the Guest Portal.');
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, 'party/details');
    } finally {
      setSettingsSaving(false);
    }
  };

  const handleSaveCoOrganizer = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || !sessionToken) return;
    setCoErr('');
    setCoMsg('');

    const cleanEmail = sanitizeText(coEmailInput, VALIDATION_LIMITS.CO_ORGANIZER_EMAIL_MAX).toLowerCase();
    const cleanName = sanitizeText(coNameInput, VALIDATION_LIMITS.CO_ORGANIZER_NAME_MAX);

    if (!VALIDATION_LIMITS.EMAIL_PATTERN.test(cleanEmail)) {
      setCoErr('Please enter a valid Google email address.');
      return;
    }
    if (!cleanName) {
      setCoErr('Please enter the co-organizer name.');
      return;
    }
    if (coPasswordInput && coPasswordInput.length < 4) {
      setCoErr('Co-organizer password must be at least 4 characters (or leave blank to keep existing).');
      return;
    }

    setCoSaving(true);
    try {
      const idToken = await user.getIdToken();
      const res = await fetch('/api/organizer/co-organizer', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${sessionToken}`,
        },
        body: JSON.stringify({
          idToken,
          email: cleanEmail,
          name: cleanName,
          password: coPasswordInput,
        }),
      });
      const data = (await res.json()) as { coOrganizer?: CoOrganizerInfo; error?: string };
      if (!res.ok || !data.coOrganizer) {
        setCoErr(data.error || 'Could not save co-organizer on server.');
        setCoSaving(false);
        return;
      }

      // Mirror co-organizer authorization to Firestore rules document
      await setDoc(doc(db, 'co_organizers', 'secondary'), {
        email: cleanEmail,
        name: cleanName,
        addedBy: user.uid,
        updatedAt: serverTimestamp(),
      });

      setCoOrganizer(data.coOrganizer);
      setCoPasswordInput('');
      setCoMsg(`${cleanName} (${cleanEmail}) now has organizer access.`);
    } catch (error) {
      if (error instanceof Error && error.message.includes('Missing or insufficient permissions')) {
        handleFirestoreError(error, OperationType.WRITE, 'co_organizers/secondary');
      }
      setCoErr(error instanceof Error ? error.message : 'Unable to save co-organizer.');
    } finally {
      setCoSaving(false);
    }
  };

  const handleRemoveCoOrganizer = async () => {
    if (!user || !sessionToken) return;
    setCoErr('');
    setCoMsg('');
    setCoSaving(true);
    try {
      const idToken = await user.getIdToken();
      const res = await fetch('/api/organizer/co-organizer', {
        method: 'DELETE',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${sessionToken}`,
        },
        body: JSON.stringify({ idToken }),
      });
      const data = (await res.json()) as { ok?: boolean; error?: string };
      if (!res.ok) {
        setCoErr(data.error || 'Could not remove co-organizer.');
        setCoSaving(false);
        return;
      }

      await deleteDoc(doc(db, 'co_organizers', 'secondary'));
      setCoOrganizer(null);
      setCoNameInput('');
      setCoEmailInput('');
      setCoPasswordInput('');
      setCoMsg('Co-organizer access has been revoked.');
    } catch (error) {
      if (error instanceof Error && error.message.includes('Missing or insufficient permissions')) {
        handleFirestoreError(error, OperationType.DELETE, 'co_organizers/secondary');
      }
      setCoErr('Unable to remove co-organizer.');
    } finally {
      setCoSaving(false);
    }
  };

  const handleChangePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setPwChangeErr('');
    setPwChangeMsg('');
    if (newPw.length < 4) {
      setPwChangeErr('New password must be at least 4 characters.');
      return;
    }
    try {
      const res = await fetch('/api/organizer/change-password', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${sessionToken}`,
        },
        body: JSON.stringify({ currentPassword: currentPw, newPassword: newPw }),
      });
      const data = (await res.json()) as { ok?: boolean; error?: string };
      if (!res.ok) {
        setPwChangeErr(data.error || 'Could not update password.');
        return;
      }
      setCurrentPw('');
      setNewPw('');
      setPwChangeMsg('Organizer password updated.');
    } catch {
      setPwChangeErr('Network error while updating password.');
    }
  };

  if (statusLoading) {
    return (
      <div className="max-w-md mx-auto my-16 bg-[#131519] border border-white/10 rounded-xl p-8 text-center text-sm text-[#A1A5AE]">
        Checking organizer console lock...
      </div>
    );
  }

  // Stage 1: Password Gate (no organizer emails or DB hints exposed)
  if (!challengeToken) {
    return (
      <div className="max-w-md mx-auto my-12 bg-[#131519] border border-white/10 rounded-xl p-7 sm:p-9 space-y-6">
        <div className="space-y-2">
          <div className="flex items-center gap-2 text-amber-400 text-xs font-medium">
            <Lock className="w-4 h-4" />
            <span>Restricted Host Access</span>
          </div>
          <h1 className="font-display text-2xl font-semibold text-[#F4F2EE]">
            {passwordConfigured ? 'Organizer Sign In' : 'Set Primary Organizer Password'}
          </h1>
          <p className="text-sm text-[#A1A5AE]">
            {passwordConfigured
              ? 'Enter your organizer name and password to proceed to account verification.'
              : 'Create a password (minimum 4 characters) to lock your organizer console.'}
          </p>
        </div>

        <form onSubmit={passwordConfigured ? handleLogin : handleSetupPassword} className="space-y-4">
          {passwordConfigured && (
            <div>
              <label htmlFor="org-name" className="block text-xs font-medium text-[#A1A5AE] mb-1.5">
                Organizer Name (Optional)
              </label>
              <input
                id="org-name"
                type="text"
                autoComplete="username"
                value={organizerNameInput}
                onChange={(e) => setOrganizerNameInput(e.target.value)}
                placeholder="Enter your organizer name"
                className="w-full px-3.5 py-2.5 text-sm bg-[#0B0C0E] border border-white/12 rounded-lg text-[#F4F2EE] placeholder:text-[#5E636E] focus:outline-none focus:border-amber-400"
              />
            </div>
          )}

          <div>
            <label htmlFor="org-password" className="block text-xs font-medium text-[#A1A5AE] mb-1.5">
              Organizer Password
            </label>
            <input
              id="org-password"
              type="password"
              required
              autoComplete={passwordConfigured ? 'current-password' : 'new-password'}
              value={passwordInput}
              onChange={(e) => setPasswordInput(e.target.value)}
              placeholder={passwordConfigured ? 'Enter password' : 'Minimum 4 characters'}
              className="w-full px-3.5 py-2.5 text-sm bg-[#0B0C0E] border border-white/12 rounded-lg text-[#F4F2EE] placeholder:text-[#5E636E] focus:outline-none focus:border-amber-400"
            />
          </div>

          {!passwordConfigured && (
            <div>
              <label htmlFor="org-password-confirm" className="block text-xs font-medium text-[#A1A5AE] mb-1.5">
                Confirm Password
              </label>
              <input
                id="org-password-confirm"
                type="password"
                required
                autoComplete="new-password"
                value={confirmPasswordInput}
                onChange={(e) => setConfirmPasswordInput(e.target.value)}
                placeholder="Re-enter password"
                className="w-full px-3.5 py-2.5 text-sm bg-[#0B0C0E] border border-white/12 rounded-lg text-[#F4F2EE] placeholder:text-[#5E636E] focus:outline-none focus:border-amber-400"
              />
            </div>
          )}

          {authError && (
            <p className="text-sm text-red-400" role="alert">
              {authError}
            </p>
          )}

          <div className="flex items-center justify-between gap-3 pt-2">
            <button
              type="submit"
              disabled={authBusy}
              className="flex-1 py-2.5 px-4 text-sm font-semibold bg-amber-500 text-[#0B0C0E] rounded-lg hover:bg-amber-400 disabled:opacity-60 transition-colors whitespace-nowrap"
            >
              {authBusy ? 'Verifying...' : passwordConfigured ? 'Continue' : 'Save Password & Continue'}
            </button>
            <button
              type="button"
              onClick={onBackToGuest}
              className="py-2.5 px-4 text-sm text-[#A1A5AE] hover:text-[#F4F2EE] transition-colors whitespace-nowrap shrink-0"
            >
              Back
            </button>
          </div>
        </form>
      </div>
    );
  }

  // Stage 2: Backend Google ID Token Verification (server checks allowlist without exposing emails)
  if (!authReady || !sessionToken || !organizerRole) {
    return (
      <div className="max-w-lg mx-auto my-12 bg-[#131519] border border-white/10 rounded-xl p-7 sm:p-9 space-y-6">
        <div className="space-y-2">
          <div className="flex items-center gap-2 text-amber-400 text-xs font-medium">
            <ShieldCheck className="w-4 h-4" />
            <span>Step 2 of 2 · Account Verification</span>
          </div>
          <h1 className="font-display text-2xl font-semibold text-[#F4F2EE]">
            Verify Organizer Google Account
          </h1>
          <p className="text-sm text-[#A1A5AE] leading-relaxed">
            Sign in with your authorized organizer or co-organizer Google account. The server will verify your credentials before granting dashboard access.
          </p>
        </div>

        {verifyingGoogle && (
          <p className="text-xs text-amber-400">Verifying Google token with backend...</p>
        )}

        {authError && (
          <div className="p-3.5 bg-red-950/30 border border-red-500/30 rounded-lg text-xs text-red-300" role="alert">
            {authError}
          </div>
        )}

        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            disabled={verifyingGoogle}
            onClick={async () => {
              setAuthError('');
              await onSignIn();
            }}
            className="px-5 py-2.5 text-sm font-semibold bg-amber-500 text-[#0B0C0E] rounded-lg hover:bg-amber-400 disabled:opacity-60 transition-colors whitespace-nowrap shrink-0"
          >
            {user ? 'Switch Google Account' : 'Sign in with Google'}
          </button>
          {user && (
            <button
              type="button"
              onClick={onSignOut}
              className="px-4 py-2.5 text-sm text-[#A1A5AE] border border-white/10 rounded-lg hover:text-[#F4F2EE] transition-colors whitespace-nowrap shrink-0"
            >
              Sign out
            </button>
          )}
          <button
            type="button"
            onClick={handleLockConsole}
            className="px-4 py-2.5 text-sm text-[#8D929C] hover:text-[#F4F2EE] transition-colors whitespace-nowrap shrink-0"
          >
            Lock Panel
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-8 pb-20">
      {/* Header Bar */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-white/10 pb-6">
        <div>
          <h1 className="font-display text-2xl sm:text-3xl font-semibold text-[#F4F2EE]">
            Organizer Dashboard
          </h1>
          <p className="text-sm text-[#A1A5AE] mt-1">
            {party.title} · {organizerRole === 'primary' ? 'Primary Organizer' : 'Co-Organizer'} ({user?.email})
          </p>
        </div>
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={handleLockConsole}
            className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-[#F4F2EE] bg-white/[0.04] border border-white/10 rounded-lg hover:bg-white/[0.08] transition-colors whitespace-nowrap shrink-0"
          >
            <Lock className="w-3.5 h-3.5 text-amber-400" />
            Lock Console
          </button>
        </div>
      </div>

      {/* 4-Metric KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 bg-[#131519] border border-white/10 rounded-xl divide-y lg:divide-y-0 lg:divide-x divide-white/10">
        <div className="p-5 sm:p-6">
          <p className="text-xs text-[#8D929C]">Confirmed Headcount</p>
          <p className="mt-1.5 font-mono text-2xl font-medium text-[#F4F2EE] tabular-nums">
            {metrics.confirmedHeadcount} / {party.maxCapacity}
          </p>
        </div>
        <div className="p-5 sm:p-6">
          <p className="text-xs text-[#8D929C]">Paid · Needs Approval</p>
          <p className="mt-1.5 font-mono text-2xl font-medium text-amber-400 tabular-nums">
            {metrics.paidAwaiting}
          </p>
        </div>
        <div className="p-5 sm:p-6">
          <p className="text-xs text-[#8D929C]">Awaiting Payment</p>
          <p className="mt-1.5 font-mono text-2xl font-medium text-[#F4F2EE] tabular-nums">
            {metrics.pendingPayment}
          </p>
        </div>
        <div className="p-5 sm:p-6">
          <p className="text-xs text-[#8D929C]">Verified Collected</p>
          <p className="mt-1.5 font-mono text-2xl font-medium text-emerald-400 tabular-nums">
            {party.currency}{metrics.verifiedCollected}
          </p>
        </div>
      </div>

      {/* Workspace Segmented Sub-Navigation */}
      <div className="flex flex-wrap items-center gap-1.5 p-1 bg-[#131519] border border-white/10 rounded-lg w-fit">
        <button
          type="button"
          onClick={() => setActiveTab('approvals')}
          className={`inline-flex items-center gap-2 px-4 py-2 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
            activeTab === 'approvals'
              ? 'bg-amber-500 text-[#0B0C0E] font-semibold'
              : 'text-[#A1A5AE] hover:text-[#F4F2EE]'
          }`}
        >
          <Users className="w-3.5 h-3.5" />
          Guest Approvals ({registrations.length})
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('payment')}
          className={`inline-flex items-center gap-2 px-4 py-2 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
            activeTab === 'payment'
              ? 'bg-amber-500 text-[#0B0C0E] font-semibold'
              : 'text-[#A1A5AE] hover:text-[#F4F2EE]'
          }`}
        >
          <QrCode className="w-3.5 h-3.5" />
          Payment QR & Link
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('photos')}
          className={`inline-flex items-center gap-2 px-4 py-2 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
            activeTab === 'photos'
              ? 'bg-amber-500 text-[#0B0C0E] font-semibold'
              : 'text-[#A1A5AE] hover:text-[#F4F2EE]'
          }`}
        >
          <Camera className="w-3.5 h-3.5" />
          Cafe Photos ({cafePhotos.length})
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('settings')}
          className={`inline-flex items-center gap-2 px-4 py-2 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
            activeTab === 'settings'
              ? 'bg-amber-500 text-[#0B0C0E] font-semibold'
              : 'text-[#A1A5AE] hover:text-[#F4F2EE]'
          }`}
        >
          <Settings className="w-3.5 h-3.5" />
          Party Details
        </button>
        {organizerRole === 'primary' && (
          <button
            type="button"
            onClick={() => setActiveTab('security')}
            className={`inline-flex items-center gap-2 px-4 py-2 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
              activeTab === 'security'
                ? 'bg-amber-500 text-[#0B0C0E] font-semibold'
                : 'text-[#A1A5AE] hover:text-[#F4F2EE]'
            }`}
          >
            <UserPlus className="w-3.5 h-3.5" />
            Co-Organizer & Security
          </button>
        )}
      </div>

      {/* Tab 1: Guest Approvals */}
      {activeTab === 'approvals' && (
        <div className="bg-[#131519] border border-white/10 rounded-xl p-6 space-y-6">
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
            <div className="flex flex-wrap items-center gap-1 p-1 bg-[#0B0C0E] border border-white/10 rounded-lg">
              {(
                [
                  ['all', 'All'],
                  ['paid', 'Paid / Review'],
                  ['pending', 'Unpaid'],
                  ['approved', 'Approved'],
                  ['denied', 'Denied'],
                ] as const
              ).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setRegFilter(key)}
                  className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                    regFilter === key
                      ? 'bg-white/12 text-[#F4F2EE]'
                      : 'text-[#8D929C] hover:text-[#F4F2EE]'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            <div className="relative w-full lg:w-72">
              <Search className="w-4 h-4 text-[#8D929C] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search name, email, UTR..."
                className="w-full pl-10 pr-3.5 py-2 text-sm bg-[#0B0C0E] border border-white/10 rounded-lg text-[#F4F2EE] placeholder:text-[#5E636E] focus:outline-none focus:border-amber-400"
              />
            </div>
          </div>

          {actionFeedback && (
            <div className="text-xs text-emerald-400 bg-emerald-950/30 border border-emerald-500/25 rounded-lg px-4 py-2.5" role="status">
              {actionFeedback}
            </div>
          )}

          {regsLoading ? (
            <div className="py-12 text-center text-sm text-[#8D929C]">
              Loading guest registrations...
            </div>
          ) : filteredRegistrations.length === 0 ? (
            <div className="py-12 text-center border border-dashed border-white/10 rounded-lg px-4 space-y-2">
              <Users className="w-7 h-7 text-[#8D929C] mx-auto" />
              <p className="text-sm font-medium text-[#D6D3CD]">No registrations in this view</p>
              <p className="text-xs text-[#8D929C]">
                Share the Guest Portal link so guests can register and submit their payment reference.
              </p>
            </div>
          ) : (
            <div className="divide-y divide-white/10">
              {filteredRegistrations.map((reg) => {
                const isBusy = updatingId === reg.id;
                const totalSpots = 1 + (reg.plusOnes || 0);
                const amountDue = totalSpots * party.entryFee;

                return (
                  <div key={reg.id} className="py-5 first:pt-0 last:pb-0 space-y-3">
                    <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
                      <div className="space-y-1 min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
                          <span className="text-base font-semibold text-[#F4F2EE]">
                            {reg.displayName}
                          </span>
                          <span className="text-xs font-mono text-[#A1A5AE] tabular-nums">
                            {totalSpots} {totalSpots === 1 ? 'spot' : 'spots'} ({party.currency}{amountDue})
                          </span>
                        </div>
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-[#8D929C]">
                          <span>{reg.email}</span>
                          {reg.phone && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span className="font-mono">{reg.phone}</span>
                            </>
                          )}
                        </div>
                        {reg.note && (
                          <p className="text-xs text-[#B8BCC5] pt-0.5">
                            Guest note: {reg.note}
                          </p>
                        )}
                      </div>

                      <div className="flex flex-col sm:flex-row sm:items-center gap-4 lg:gap-6 shrink-0">
                        <div className="space-y-1 text-left sm:text-right">
                          <div className="flex sm:justify-end items-center gap-1.5 text-xs font-medium">
                            {reg.paymentStatus === 'paid' ? (
                              <span className="text-emerald-400 inline-flex items-center gap-1">
                                <CheckCircle2 className="w-3.5 h-3.5" />
                                Paid
                              </span>
                            ) : (
                              <span className="text-amber-400 inline-flex items-center gap-1">
                                <Clock className="w-3.5 h-3.5" />
                                Payment Pending
                              </span>
                            )}
                            <span aria-hidden="true" className="text-white/25">·</span>
                            <span
                              className={
                                reg.approvalStatus === 'approved'
                                  ? 'text-emerald-400'
                                  : reg.approvalStatus === 'denied'
                                    ? 'text-red-400'
                                    : 'text-[#A1A5AE]'
                              }
                            >
                              {reg.approvalStatus === 'approved'
                                ? 'Approved'
                                : reg.approvalStatus === 'denied'
                                  ? 'Denied'
                                  : 'Awaiting Decision'}
                            </span>
                          </div>
                          {reg.paymentRef ? (
                            <p className="font-mono text-xs text-[#D6D3CD]">
                              Ref: {reg.paymentRef}
                            </p>
                          ) : (
                            <p className="text-xs text-[#5E636E]">No reference submitted</p>
                          )}
                        </div>

                        <div className="flex items-center gap-2">
                          <div
                            className="inline-flex items-center p-1 bg-[#0B0C0E] border border-white/10 rounded-lg"
                            role="group"
                            aria-label={`Approval toggle for ${reg.displayName}`}
                          >
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => handleApprovalToggle(reg, 'approved')}
                              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                                reg.approvalStatus === 'approved'
                                  ? 'bg-emerald-500 text-[#0B0C0E] font-semibold'
                                  : 'text-[#A1A5AE] hover:text-emerald-300'
                              }`}
                            >
                              <Check className="w-3.5 h-3.5" />
                              Approve
                            </button>
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => handleApprovalToggle(reg, 'denied')}
                              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                                reg.approvalStatus === 'denied'
                                  ? 'bg-red-500 text-white font-semibold'
                                  : 'text-[#A1A5AE] hover:text-red-300'
                              }`}
                            >
                              <XCircle className="w-3.5 h-3.5" />
                              Deny
                            </button>
                          </div>

                          <button
                            type="button"
                            onClick={() => {
                              setEditingNoteId(editingNoteId === reg.id ? null : reg.id);
                              setNoteDraft(reg.organizerNote);
                            }}
                            className="px-2.5 py-2 text-xs text-[#A1A5AE] border border-white/10 rounded-lg hover:text-[#F4F2EE] hover:bg-white/[0.04] transition-colors whitespace-nowrap shrink-0"
                          >
                            Note
                          </button>

                          {deletingConfirmId === reg.id ? (
                            <div className="flex items-center gap-1">
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => handleDeleteRegistration(reg)}
                                className="px-2.5 py-2 text-xs font-semibold bg-red-500 text-white rounded-lg hover:bg-red-400 whitespace-nowrap"
                              >
                                Confirm
                              </button>
                              <button
                                type="button"
                                onClick={() => setDeletingConfirmId(null)}
                                className="px-2 py-2 text-xs text-[#8D929C] hover:text-[#F4F2EE]"
                              >
                                Cancel
                              </button>
                            </div>
                          ) : (
                            <button
                              type="button"
                              onClick={() => setDeletingConfirmId(reg.id)}
                              aria-label={`Delete registration for ${reg.displayName}`}
                              className="p-2 text-[#8D929C] hover:text-red-400 transition-colors rounded-lg"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          )}
                        </div>
                      </div>
                    </div>

                    {editingNoteId === reg.id && (
                      <div className="flex flex-col sm:flex-row gap-2 pt-2">
                        <input
                          type="text"
                          maxLength={VALIDATION_LIMITS.ORGANIZER_NOTE_MAX}
                          value={noteDraft}
                          onChange={(e) => setNoteDraft(e.target.value)}
                          placeholder="Optional message shown to this guest (e.g. Payment verified, entry at gate B)"
                          className="flex-1 px-3 py-2 text-xs bg-[#0B0C0E] border border-white/12 rounded-lg text-[#F4F2EE] focus:outline-none focus:border-amber-400"
                        />
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => handleSaveNote(reg)}
                          className="px-4 py-2 text-xs font-semibold bg-amber-500 text-[#0B0C0E] rounded-lg hover:bg-amber-400 whitespace-nowrap shrink-0"
                        >
                          Save Note
                        </button>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* Tab 2: Payment QR & Link Uploader */}
      {activeTab === 'payment' && (
        <form onSubmit={handleSavePaymentConfig} className="bg-[#131519] border border-white/10 rounded-xl p-6 sm:p-8 space-y-6 max-w-3xl">
          <div className="border-b border-white/10 pb-4">
            <h2 className="font-display text-xl font-semibold text-[#F4F2EE]">
              Organizer Payment QR & Link
            </h2>
            <p className="text-sm text-[#A1A5AE] mt-1">
              Only verified organizers can upload or update payment settings. These are hidden until guests sign in.
            </p>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-12 gap-6 items-start">
            <div className="sm:col-span-5 space-y-3">
              <span className="block text-xs font-medium text-[#A1A5AE]">Payment QR Code</span>
              <div className="border border-dashed border-white/15 rounded-xl p-5 bg-[#0B0C0E] flex flex-col items-center justify-center text-center space-y-4">
                {qrDataUrl ? (
                  <div className="bg-white p-3 rounded-lg">
                    <img
                      src={qrDataUrl}
                      alt="Uploaded payment QR code"
                      className="w-44 h-44 object-contain"
                    />
                  </div>
                ) : (
                  <div className="py-8 space-y-2">
                    <QrCode className="w-10 h-10 text-[#5E636E] mx-auto" />
                    <p className="text-xs text-[#8D929C]">No QR image uploaded yet</p>
                  </div>
                )}

                <input
                  ref={qrFileInputRef}
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  onChange={handleQrFileChange}
                  className="hidden"
                />

                <div className="flex flex-wrap items-center justify-center gap-2">
                  <button
                    type="button"
                    onClick={() => qrFileInputRef.current?.click()}
                    className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold bg-white text-[#0B0C0E] rounded-lg hover:bg-neutral-200 transition-colors whitespace-nowrap"
                  >
                    <Upload className="w-3.5 h-3.5" />
                    {qrDataUrl ? 'Replace QR Image' : 'Upload QR Image'}
                  </button>
                  {qrDataUrl && (
                    <button
                      type="button"
                      onClick={() => setQrDataUrl('')}
                      className="px-3 py-2 text-xs text-red-400 hover:text-red-300 transition-colors whitespace-nowrap"
                    >
                      Remove
                    </button>
                  )}
                </div>
              </div>
            </div>

            <div className="sm:col-span-7 space-y-4">
              <div>
                <label htmlFor="payment-link-input" className="block text-xs font-medium text-[#A1A5AE] mb-1.5">
                  Payment Link (https:// or upi://)
                </label>
                <input
                  id="payment-link-input"
                  type="url"
                  maxLength={VALIDATION_LIMITS.PAYMENT_LINK_MAX}
                  value={paymentLink}
                  onChange={(e) => setPaymentLink(e.target.value)}
                  placeholder="https://rzp.io/l/your-party-link or upi://pay?pa=..."
                  className="w-full px-3.5 py-2.5 text-sm font-mono bg-[#0B0C0E] border border-white/12 rounded-lg text-[#F4F2EE] placeholder:text-[#5E636E] focus:outline-none focus:border-amber-400"
                />
              </div>

              <div>
                <label htmlFor="upi-id-input" className="block text-xs font-medium text-[#A1A5AE] mb-1.5">
                  UPI ID / Payment Handle (Copyable by Guests)
                </label>
                <input
                  id="upi-id-input"
                  type="text"
                  maxLength={VALIDATION_LIMITS.UPI_ID_MAX}
                  value={upiId}
                  onChange={(e) => setUpiId(e.target.value)}
                  placeholder="yourname@okicici or @venmo-handle"
                  className="w-full px-3.5 py-2.5 text-sm font-mono bg-[#0B0C0E] border border-white/12 rounded-lg text-[#F4F2EE] placeholder:text-[#5E636E] focus:outline-none focus:border-amber-400"
                />
              </div>

              <div>
                <label htmlFor="payment-instructions" className="block text-xs font-medium text-[#A1A5AE] mb-1.5">
                  Instructions for Guests
                </label>
                <textarea
                  id="payment-instructions"
                  rows={3}
                  maxLength={VALIDATION_LIMITS.PAYMENT_INSTRUCTIONS_MAX}
                  value={instructions}
                  onChange={(e) => setInstructions(e.target.value)}
                  className="w-full px-3.5 py-2.5 text-sm bg-[#0B0C0E] border border-white/12 rounded-lg text-[#F4F2EE] placeholder:text-[#5E636E] focus:outline-none focus:border-amber-400"
                />
              </div>
            </div>
          </div>

          {paymentErr && (
            <p className="text-sm text-red-400" role="alert">
              {paymentErr}
            </p>
          )}
          {paymentMsg && (
            <p className="text-sm text-emerald-400" role="status">
              {paymentMsg}
            </p>
          )}

          <div className="pt-2">
            <button
              type="submit"
              disabled={paymentSaving}
              className="px-6 py-2.5 text-sm font-semibold bg-amber-500 text-[#0B0C0E] rounded-lg hover:bg-amber-400 disabled:opacity-60 transition-colors whitespace-nowrap"
            >
              {paymentSaving ? 'Saving...' : 'Save Payment Settings'}
            </button>
          </div>
        </form>
      )}

      {/* Tab 3: Cafe & Venue Photos */}
      {activeTab === 'photos' && (
        <div className="bg-[#131519] border border-white/10 rounded-xl p-6 sm:p-8 space-y-6">
          <div className="border-b border-white/10 pb-4 flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="font-display text-xl font-semibold text-[#F4F2EE]">
                Cafe & Venue Photos
              </h2>
              <p className="text-sm text-[#A1A5AE] mt-1">
                Upload up to {VALIDATION_LIMITS.CAFE_PHOTO_MAX_COUNT} photos of the cafe, seating, or bar so guests can preview the vibe.
              </p>
            </div>
            <span className="font-mono text-xs text-amber-400 tabular-nums">
              {cafePhotos.length} / {VALIDATION_LIMITS.CAFE_PHOTO_MAX_COUNT} uploaded
            </span>
          </div>

          {/* Upload Row */}
          <div className="bg-[#0B0C0E] border border-white/10 rounded-xl p-5 flex flex-col sm:flex-row gap-4 sm:items-end">
            <div className="flex-1">
              <label htmlFor="cafe-photo-caption" className="block text-xs font-medium text-[#A1A5AE] mb-1.5">
                Photo Caption (Optional)
              </label>
              <input
                id="cafe-photo-caption"
                type="text"
                maxLength={VALIDATION_LIMITS.CAFE_PHOTO_CAPTION_MAX}
                value={photoCaption}
                onChange={(e) => setPhotoCaption(e.target.value)}
                placeholder="e.g. Rooftop lounge seating, Espresso & cocktail counter"
                className="w-full px-3.5 py-2.5 text-sm bg-[#131519] border border-white/12 rounded-lg text-[#F4F2EE] placeholder:text-[#5E636E] focus:outline-none focus:border-amber-400"
              />
            </div>

            <input
              ref={cafePhotoInputRef}
              type="file"
              accept="image/png,image/jpeg,image/webp"
              onChange={handleCafePhotoUpload}
              className="hidden"
            />

            <button
              type="button"
              disabled={photoUploading || cafePhotos.length >= VALIDATION_LIMITS.CAFE_PHOTO_MAX_COUNT}
              onClick={() => cafePhotoInputRef.current?.click()}
              className="inline-flex items-center justify-center gap-2 px-5 py-2.5 text-sm font-semibold bg-amber-500 text-[#0B0C0E] rounded-lg hover:bg-amber-400 disabled:opacity-50 transition-colors whitespace-nowrap shrink-0"
            >
              <Upload className="w-4 h-4" />
              {photoUploading ? 'Uploading...' : 'Add Cafe Photo'}
            </button>
          </div>

          {photoErr && (
            <p className="text-sm text-red-400" role="alert">
              {photoErr}
            </p>
          )}
          {photoMsg && (
            <p className="text-sm text-emerald-400" role="status">
              {photoMsg}
            </p>
          )}

          {cafePhotos.length === 0 ? (
            <div className="py-12 text-center border border-dashed border-white/10 rounded-lg space-y-2">
              <Camera className="w-7 h-7 text-[#8D929C] mx-auto" />
              <p className="text-sm font-medium text-[#D6D3CD]">No cafe photos added yet</p>
              <p className="text-xs text-[#8D929C]">
                Add photos above to showcase the cafe interior, terrace, or menu setup on the Guest Portal.
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-5">
              {cafePhotos.map((photo) => (
                <div
                  key={photo.id}
                  className="bg-[#0B0C0E] border border-white/10 rounded-xl overflow-hidden flex flex-col"
                >
                  <div className="aspect-[4/3] bg-[#131519]">
                    <img
                      src={photo.imageDataUrl}
                      alt={photo.caption || 'Cafe photo'}
                      referrerPolicy="no-referrer"
                      className="w-full h-full object-cover"
                    />
                  </div>
                  <div className="p-3.5 border-t border-white/10 flex items-center justify-between gap-2">
                    <span className="text-xs text-[#D6D3CD] truncate">
                      {photo.caption || 'Untitled cafe photo'}
                    </span>
                    <button
                      type="button"
                      onClick={() => handleDeleteCafePhoto(photo)}
                      aria-label="Delete cafe photo"
                      className="p-1.5 text-[#8D929C] hover:text-red-400 transition-colors rounded"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Tab 4: Party Details */}
      {activeTab === 'settings' && (
        <form onSubmit={handleSavePartyDetails} className="bg-[#131519] border border-white/10 rounded-xl p-6 sm:p-8 space-y-5 max-w-3xl">
          <div className="border-b border-white/10 pb-4">
            <h2 className="font-display text-xl font-semibold text-[#F4F2EE]">
              Party Details & Capacity
            </h2>
            <p className="text-sm text-[#A1A5AE] mt-1">
              Update the event details and maximum guest limit shown on the Guest Portal.
            </p>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label htmlFor="party-title" className="block text-xs font-medium text-[#A1A5AE] mb-1.5">
                Party Name
              </label>
              <input
                id="party-title"
                type="text"
                required
                maxLength={VALIDATION_LIMITS.PARTY_TITLE_MAX}
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                className="w-full px-3.5 py-2.5 text-sm bg-[#0B0C0E] border border-white/12 rounded-lg text-[#F4F2EE] focus:outline-none focus:border-amber-400"
              />
            </div>

            <div>
              <label htmlFor="party-host" className="block text-xs font-medium text-[#A1A5AE] mb-1.5">
                Host Name
              </label>
              <input
                id="party-host"
                type="text"
                required
                maxLength={VALIDATION_LIMITS.PARTY_HOST_MAX}
                value={hostName}
                onChange={(e) => setHostName(e.target.value)}
                className="w-full px-3.5 py-2.5 text-sm bg-[#0B0C0E] border border-white/12 rounded-lg text-[#F4F2EE] focus:outline-none focus:border-amber-400"
              />
            </div>
          </div>

          <div>
            <label htmlFor="party-subtitle" className="block text-xs font-medium text-[#A1A5AE] mb-1.5">
              Description
            </label>
            <textarea
              id="party-subtitle"
              rows={2}
              maxLength={VALIDATION_LIMITS.PARTY_SUBTITLE_MAX}
              value={subtitle}
              onChange={(e) => setSubtitle(e.target.value)}
              className="w-full px-3.5 py-2.5 text-sm bg-[#0B0C0E] border border-white/12 rounded-lg text-[#F4F2EE] focus:outline-none focus:border-amber-400"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label htmlFor="party-date" className="block text-xs font-medium text-[#A1A5AE] mb-1.5">
                Date
              </label>
              <input
                id="party-date"
                type="text"
                required
                maxLength={VALIDATION_LIMITS.PARTY_DATE_MAX}
                value={dateLabel}
                onChange={(e) => setDateLabel(e.target.value)}
                className="w-full px-3.5 py-2.5 text-sm bg-[#0B0C0E] border border-white/12 rounded-lg text-[#F4F2EE] focus:outline-none focus:border-amber-400"
              />
            </div>

            <div>
              <label htmlFor="party-time" className="block text-xs font-medium text-[#A1A5AE] mb-1.5">
                Time
              </label>
              <input
                id="party-time"
                type="text"
                required
                maxLength={VALIDATION_LIMITS.PARTY_TIME_MAX}
                value={timeLabel}
                onChange={(e) => setTimeLabel(e.target.value)}
                className="w-full px-3.5 py-2.5 text-sm bg-[#0B0C0E] border border-white/12 rounded-lg text-[#F4F2EE] focus:outline-none focus:border-amber-400"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label htmlFor="party-venue" className="block text-xs font-medium text-[#A1A5AE] mb-1.5">
                Venue / Cafe Name
              </label>
              <input
                id="party-venue"
                type="text"
                required
                maxLength={VALIDATION_LIMITS.PARTY_VENUE_MAX}
                value={venue}
                onChange={(e) => setVenue(e.target.value)}
                className="w-full px-3.5 py-2.5 text-sm bg-[#0B0C0E] border border-white/12 rounded-lg text-[#F4F2EE] focus:outline-none focus:border-amber-400"
              />
            </div>

            <div>
              <label htmlFor="party-dress" className="block text-xs font-medium text-[#A1A5AE] mb-1.5">
                Dress Code
              </label>
              <input
                id="party-dress"
                type="text"
                maxLength={VALIDATION_LIMITS.PARTY_DRESS_MAX}
                value={dressCode}
                onChange={(e) => setDressCode(e.target.value)}
                className="w-full px-3.5 py-2.5 text-sm bg-[#0B0C0E] border border-white/12 rounded-lg text-[#F4F2EE] focus:outline-none focus:border-amber-400"
              />
            </div>
          </div>

          <div>
            <label htmlFor="party-map-link" className="block text-xs font-medium text-[#A1A5AE] mb-1.5">
              Venue Map Link (Google Maps / Apple Maps URL, Optional)
            </label>
            <input
              id="party-map-link"
              type="url"
              maxLength={VALIDATION_LIMITS.MAP_LINK_MAX}
              value={mapLink}
              onChange={(e) => setMapLink(e.target.value)}
              placeholder="https://maps.app.goo.gl/..."
              className="w-full px-3.5 py-2.5 text-sm font-mono bg-[#0B0C0E] border border-white/12 rounded-lg text-[#F4F2EE] placeholder:text-[#5E636E] focus:outline-none focus:border-amber-400"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div>
              <label htmlFor="party-currency" className="block text-xs font-medium text-[#A1A5AE] mb-1.5">
                Currency
              </label>
              <input
                id="party-currency"
                type="text"
                required
                maxLength={VALIDATION_LIMITS.PARTY_CURRENCY_MAX}
                value={currency}
                onChange={(e) => setCurrency(e.target.value)}
                className="w-full px-3.5 py-2.5 text-sm bg-[#0B0C0E] border border-white/12 rounded-lg text-[#F4F2EE] focus:outline-none focus:border-amber-400"
              />
            </div>

            <div>
              <label htmlFor="party-fee" className="block text-xs font-medium text-[#A1A5AE] mb-1.5">
                Entry Fee Per Person
              </label>
              <input
                id="party-fee"
                type="number"
                min={0}
                max={VALIDATION_LIMITS.PARTY_FEE_MAX}
                value={entryFee}
                onChange={(e) => setEntryFee(e.target.value)}
                className="w-full px-3.5 py-2.5 text-sm font-mono bg-[#0B0C0E] border border-white/12 rounded-lg text-[#F4F2EE] focus:outline-none focus:border-amber-400"
              />
            </div>

            <div>
              <label htmlFor="party-cap" className="block text-xs font-medium text-[#A1A5AE] mb-1.5">
                Max Guest Capacity
              </label>
              <input
                id="party-cap"
                type="number"
                min={VALIDATION_LIMITS.PARTY_CAPACITY_MIN}
                max={VALIDATION_LIMITS.PARTY_CAPACITY_MAX}
                value={maxCapacity}
                onChange={(e) => setMaxCapacity(e.target.value)}
                className="w-full px-3.5 py-2.5 text-sm font-mono bg-[#0B0C0E] border border-white/12 rounded-lg text-[#F4F2EE] focus:outline-none focus:border-amber-400"
              />
            </div>
          </div>

          {settingsErr && (
            <p className="text-sm text-red-400" role="alert">
              {settingsErr}
            </p>
          )}
          {settingsMsg && (
            <p className="text-sm text-emerald-400" role="status">
              {settingsMsg}
            </p>
          )}

          <div className="pt-2">
            <button
              type="submit"
              disabled={settingsSaving}
              className="px-6 py-2.5 text-sm font-semibold bg-amber-500 text-[#0B0C0E] rounded-lg hover:bg-amber-400 disabled:opacity-60 transition-colors whitespace-nowrap"
            >
              {settingsSaving ? 'Saving...' : 'Save Party Details'}
            </button>
          </div>
        </form>
      )}

      {/* Tab 5: Co-Organizer Management & Password Security (Primary Organizer Only) */}
      {activeTab === 'security' && organizerRole === 'primary' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-8 items-start">
          {/* 2nd Organizer Setup */}
          <form onSubmit={handleSaveCoOrganizer} className="bg-[#131519] border border-white/10 rounded-xl p-6 sm:p-8 space-y-5">
            <div className="border-b border-white/10 pb-4">
              <h2 className="font-display text-xl font-semibold text-[#F4F2EE]">
                Second Organizer Access
              </h2>
              <p className="text-sm text-[#A1A5AE] mt-1">
                Grant 1 trusted co-organizer access to approve guests, verify payments, upload QR settings, and manage cafe photos.
              </p>
            </div>

            {coOrganizer && (
              <div
                className={`p-4 bg-[#0B0C0E] border rounded-lg flex items-center justify-between gap-4 ${
                  coOrganizer.email ? 'border-emerald-500/30' : 'border-amber-500/35'
                }`}
              >
                <div className="min-w-0">
                  <p className="text-sm font-semibold text-[#F4F2EE] truncate">{coOrganizer.name}</p>
                  <p
                    className={`text-xs font-mono truncate ${
                      coOrganizer.email ? 'text-emerald-400' : 'text-amber-400'
                    }`}
                  >
                    {coOrganizer.email || 'Google email not linked yet — enter below to activate'}
                  </p>
                </div>
                {!coOrgManagedByEnv && (
                  <button
                    type="button"
                    disabled={coSaving}
                    onClick={handleRemoveCoOrganizer}
                    className="px-3 py-1.5 text-xs font-medium text-red-400 border border-red-500/30 rounded-lg hover:bg-red-950/40 whitespace-nowrap shrink-0"
                  >
                    Remove
                  </button>
                )}
              </div>
            )}

            {coOrgManagedByEnv ? (
              <p className="text-xs text-[#8D929C]">
                Co-organizer is currently configured via environment secrets.
              </p>
            ) : (
              <>
                <div>
                  <label htmlFor="co-name" className="block text-xs font-medium text-[#A1A5AE] mb-1.5">
                    Co-Organizer Name
                  </label>
                  <input
                    id="co-name"
                    type="text"
                    required
                    maxLength={VALIDATION_LIMITS.CO_ORGANIZER_NAME_MAX}
                    value={coNameInput}
                    onChange={(e) => setCoNameInput(e.target.value)}
                    placeholder="e.g. Rohan"
                    className="w-full px-3.5 py-2.5 text-sm bg-[#0B0C0E] border border-white/12 rounded-lg text-[#F4F2EE] focus:outline-none focus:border-amber-400"
                  />
                </div>

                <div>
                  <label htmlFor="co-email" className="block text-xs font-medium text-[#A1A5AE] mb-1.5">
                    Co-Organizer Google Email
                  </label>
                  <input
                    id="co-email"
                    type="email"
                    required
                    maxLength={VALIDATION_LIMITS.CO_ORGANIZER_EMAIL_MAX}
                    value={coEmailInput}
                    onChange={(e) => setCoEmailInput(e.target.value)}
                    placeholder="cohost@gmail.com"
                    className="w-full px-3.5 py-2.5 text-sm font-mono bg-[#0B0C0E] border border-white/12 rounded-lg text-[#F4F2EE] focus:outline-none focus:border-amber-400"
                  />
                </div>

                <div>
                  <label htmlFor="co-password" className="block text-xs font-medium text-[#A1A5AE] mb-1.5">
                    Dedicated Password for Co-Organizer (Optional)
                  </label>
                  <input
                    id="co-password"
                    type="password"
                    value={coPasswordInput}
                    onChange={(e) => setCoPasswordInput(e.target.value)}
                    placeholder={
                      coOrganizer?.hasSeparatePassword
                        ? 'Leave blank to keep existing password'
                        : 'Min 4 chars, or leave blank to share yours'
                    }
                    className="w-full px-3.5 py-2.5 text-sm bg-[#0B0C0E] border border-white/12 rounded-lg text-[#F4F2EE] focus:outline-none focus:border-amber-400"
                  />
                </div>

                {coErr && (
                  <p className="text-sm text-red-400" role="alert">
                    {coErr}
                  </p>
                )}
                {coMsg && (
                  <p className="text-sm text-emerald-400" role="status">
                    {coMsg}
                  </p>
                )}

                <button
                  type="submit"
                  disabled={coSaving}
                  className="px-6 py-2.5 text-sm font-semibold bg-amber-500 text-[#0B0C0E] rounded-lg hover:bg-amber-400 disabled:opacity-60 transition-colors whitespace-nowrap"
                >
                  {coSaving ? 'Saving...' : coOrganizer ? 'Update Co-Organizer' : 'Add Co-Organizer'}
                </button>
              </>
            )}
          </form>

          {/* Primary Organizer Password Rotation */}
          {canChangePassword && (
            <form onSubmit={handleChangePassword} className="bg-[#131519] border border-white/10 rounded-xl p-6 sm:p-8 space-y-5">
              <div className="border-b border-white/10 pb-4">
                <div className="flex items-center gap-2">
                  <KeyRound className="w-4 h-4 text-amber-400" />
                  <h2 className="font-display text-xl font-semibold text-[#F4F2EE]">
                    Update Primary Password
                  </h2>
                </div>
                <p className="text-sm text-[#A1A5AE] mt-1">
                  Rotate the primary organizer password required to unlock this console.
                </p>
              </div>

              <div>
                <label htmlFor="current-pw" className="block text-xs font-medium text-[#A1A5AE] mb-1.5">
                  Current Password
                </label>
                <input
                  id="current-pw"
                  type="password"
                  required
                  value={currentPw}
                  onChange={(e) => setCurrentPw(e.target.value)}
                  className="w-full px-3.5 py-2.5 text-sm bg-[#0B0C0E] border border-white/12 rounded-lg text-[#F4F2EE] focus:outline-none focus:border-amber-400"
                />
              </div>

              <div>
                <label htmlFor="new-pw" className="block text-xs font-medium text-[#A1A5AE] mb-1.5">
                  New Password (min 4 characters)
                </label>
                <input
                  id="new-pw"
                  type="password"
                  required
                  value={newPw}
                  onChange={(e) => setNewPw(e.target.value)}
                  className="w-full px-3.5 py-2.5 text-sm bg-[#0B0C0E] border border-white/12 rounded-lg text-[#F4F2EE] focus:outline-none focus:border-amber-400"
                />
              </div>

              {pwChangeErr && (
                <p className="text-sm text-red-400" role="alert">
                  {pwChangeErr}
                </p>
              )}
              {pwChangeMsg && (
                <p className="text-sm text-emerald-400" role="status">
                  {pwChangeMsg}
                </p>
              )}

              <button
                type="submit"
                className="px-6 py-2.5 text-sm font-semibold bg-amber-500 text-[#0B0C0E] rounded-lg hover:bg-amber-400 transition-colors whitespace-nowrap"
              >
                Update Password
              </button>
            </form>
          )}
        </div>
      )}
    </div>
  );
};
