import { useEffect, useState } from 'react';
import { onAuthStateChanged, type User } from 'firebase/auth';
import {
  collection,
  doc,
  limit,
  onSnapshot,
  orderBy,
  query,
  where,
} from 'firebase/firestore';
import {
  auth,
  db,
  handleFirestoreError,
  OperationType,
  signInWithGooglePopup,
  signOutFirebase,
} from './firebase';
import { ErrorBoundary } from './components/ErrorBoundary';
import { GuestPortal } from './components/GuestPortal';
import { OrganizerDashboard } from './components/OrganizerDashboard';
import {
  type CafePhoto,
  type ConfirmedGuest,
  DEFAULT_PARTY_DETAILS,
  DEFAULT_PAYMENT_CONFIG,
  type GuestRegistration,
  type PartyDetails,
  type PartyPaymentConfig,
} from './types';

type ActiveView = 'guest' | 'organizer';

function getInitialView(): ActiveView {
  return window.location.pathname === '/organizer' ? 'organizer' : 'guest';
}

function AppShell() {
  const [view, setView] = useState<ActiveView>(getInitialView);
  const [authReady, setAuthReady] = useState(false);
  const [user, setUser] = useState<User | null>(null);

  const [party, setParty] = useState<PartyDetails>(DEFAULT_PARTY_DETAILS);
  const [paymentConfig, setPaymentConfig] = useState<PartyPaymentConfig>(DEFAULT_PAYMENT_CONFIG);
  const [cafePhotos, setCafePhotos] = useState<CafePhoto[]>([]);
  const [confirmedGuests, setConfirmedGuests] = useState<ConfirmedGuest[]>([]);
  const [myRegistration, setMyRegistration] = useState<GuestRegistration | null>(null);
  const [registrationLoading, setRegistrationLoading] = useState(false);

  const switchView = (nextView: ActiveView) => {
    setView(nextView);
    const targetPath = nextView === 'organizer' ? '/organizer' : '/';
    if (window.location.pathname !== targetPath) {
      window.history.pushState({}, '', targetPath);
    }
  };

  useEffect(() => {
    const onPopState = () => {
      setView(getInitialView());
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  // Auth Readiness Gate
  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, (firebaseUser) => {
      setUser(firebaseUser);
      setAuthReady(true);
    });
    return unsubscribe;
  }, []);

  // Public live listener: Party Details (no PII or payment info)
  useEffect(() => {
    const path = 'party/details';
    const unsubscribe = onSnapshot(
      doc(db, 'party', 'details'),
      (snap) => {
        if (snap.exists()) {
          const data = snap.data();
          setParty({
            title: String(data.title || DEFAULT_PARTY_DETAILS.title),
            subtitle: String(data.subtitle ?? DEFAULT_PARTY_DETAILS.subtitle),
            dateLabel: String(data.dateLabel || DEFAULT_PARTY_DETAILS.dateLabel),
            timeLabel: String(data.timeLabel || DEFAULT_PARTY_DETAILS.timeLabel),
            venue: String(data.venue || DEFAULT_PARTY_DETAILS.venue),
            mapLink: String(data.mapLink || ''),
            entryFee: Number(data.entryFee ?? DEFAULT_PARTY_DETAILS.entryFee),
            currency: String(data.currency || DEFAULT_PARTY_DETAILS.currency),
            maxCapacity: Number(data.maxCapacity ?? DEFAULT_PARTY_DETAILS.maxCapacity),
            confirmedHeadcount: Number(data.confirmedHeadcount ?? 0),
            hostName: String(data.hostName || DEFAULT_PARTY_DETAILS.hostName),
            dressCode: String(data.dressCode ?? DEFAULT_PARTY_DETAILS.dressCode),
            updatedAt: data.updatedAt,
          });
        }
      },
      (error) => {
        handleFirestoreError(error, OperationType.GET, path);
      }
    );
    return unsubscribe;
  }, []);

  // Verified-User-Only live listener: Payment QR & Link (hidden from unauthenticated visitors)
  const verifiedUid = user?.emailVerified ? user.uid : null;
  useEffect(() => {
    if (!authReady || !verifiedUid) {
      setPaymentConfig(DEFAULT_PAYMENT_CONFIG);
      return;
    }

    const path = 'party/payment';
    const unsubscribe = onSnapshot(
      doc(db, 'party', 'payment'),
      (snap) => {
        if (snap.exists()) {
          const data = snap.data();
          setPaymentConfig({
            paymentLink: String(data.paymentLink || ''),
            upiId: String(data.upiId || ''),
            instructions: String(data.instructions || DEFAULT_PAYMENT_CONFIG.instructions),
            qrDataUrl: String(data.qrDataUrl || ''),
            updatedAt: data.updatedAt,
          });
        }
      },
      (error) => {
        handleFirestoreError(error, OperationType.GET, path);
      }
    );
    return unsubscribe;
  }, [authReady, verifiedUid]);

  // Public live listener: Cafe & Venue Photos
  useEffect(() => {
    const path = 'cafe_photos';
    const q = query(
      collection(db, path),
      where('sortOrder', '>=', 0),
      where('sortOrder', '<=', 20),
      orderBy('sortOrder', 'asc'),
      limit(8)
    );
    const unsubscribe = onSnapshot(
      q,
      (snap) => {
        const items: CafePhoto[] = snap.docs.map((d) => {
          const data = d.data();
          return {
            id: d.id,
            caption: String(data.caption || ''),
            imageDataUrl: String(data.imageDataUrl || ''),
            sortOrder: Number(data.sortOrder ?? 0),
            uploadedBy: String(data.uploadedBy || ''),
            createdAt: data.createdAt,
          };
        });
        setCafePhotos(items);
      },
      (error) => {
        handleFirestoreError(error, OperationType.LIST, path);
      }
    );
    return unsubscribe;
  }, []);

  // Public live listener: Confirmed Guests ("Who's Coming" - strictly non-PII)
  useEffect(() => {
    const path = 'confirmed_guests';
    const q = query(
      collection(db, path),
      where('status', '==', 'confirmed'),
      limit(100)
    );
    const unsubscribe = onSnapshot(
      q,
      (snap) => {
        const items: ConfirmedGuest[] = snap.docs.map((d) => {
          const data = d.data();
          return {
            id: d.id,
            displayName: String(data.displayName || ''),
            plusOnes: Number(data.plusOnes || 0),
            note: String(data.note || ''),
            status: 'confirmed',
            confirmedAt: data.confirmedAt,
          };
        });
        items.sort((a, b) => a.displayName.localeCompare(b.displayName));
        setConfirmedGuests(items);
      },
      (error) => {
        handleFirestoreError(error, OperationType.LIST, path);
      }
    );
    return unsubscribe;
  }, []);

  // Authenticated user's own registration live listener
  const uid = user?.uid;
  useEffect(() => {
    if (!authReady || !uid) {
      setMyRegistration(null);
      setRegistrationLoading(false);
      return;
    }

    setRegistrationLoading(true);
    const path = `registrations/${uid}`;
    const unsubscribe = onSnapshot(
      doc(db, 'registrations', uid),
      (snap) => {
        if (snap.exists()) {
          const data = snap.data();
          setMyRegistration({
            id: snap.id,
            uid: String(data.uid || snap.id),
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
          });
        } else {
          setMyRegistration(null);
        }
        setRegistrationLoading(false);
      },
      (error) => {
        setRegistrationLoading(false);
        handleFirestoreError(error, OperationType.GET, path);
      }
    );
    return unsubscribe;
  }, [authReady, uid]);

  const handleSignIn = async () => {
    await signInWithGooglePopup();
  };

  const handleSignOut = async () => {
    await signOutFirebase();
  };

  const navigateToGuestSection = (hash: string) => {
    switchView('guest');
    setTimeout(() => {
      const target = document.querySelector(hash);
      target?.scrollIntoView({ behavior: 'smooth' });
    }, 50);
  };

  return (
    <div className="min-h-screen bg-[#0B0C0E] text-[#F4F2EE] flex flex-col">
      {/* Strict 3-Zone Top Bar Contract (guest-focused; no prominent organizer button) */}
      <header className="sticky top-0 z-30 bg-[#0B0C0E]/95 backdrop-blur-md border-b border-white/10">
        <div className="max-w-[1200px] mx-auto px-5 sm:px-8 h-16 flex items-center justify-between gap-8">
          <button
            type="button"
            onClick={() => switchView('guest')}
            className="font-display text-lg font-bold tracking-tight text-[#F4F2EE] whitespace-nowrap shrink-0 hover:text-amber-400 transition-colors"
          >
            GuestPass
          </button>

          <nav className="hidden md:flex items-center gap-7 text-sm font-medium text-[#A1A5AE]">
            <button
              type="button"
              onClick={() => navigateToGuestSection('#party-info')}
              className="hover:text-[#F4F2EE] transition-colors whitespace-nowrap shrink-0"
            >
              Party Info
            </button>
            {cafePhotos.length > 0 && (
              <button
                type="button"
                onClick={() => navigateToGuestSection('#cafe-photos')}
                className="hover:text-[#F4F2EE] transition-colors whitespace-nowrap shrink-0"
              >
                Cafe Photos
              </button>
            )}
            <button
              type="button"
              onClick={() => navigateToGuestSection('#guest-list')}
              className="hover:text-[#F4F2EE] transition-colors whitespace-nowrap shrink-0"
            >
              Who's Coming
            </button>
            <button
              type="button"
              onClick={() => navigateToGuestSection('#your-pass')}
              className="hover:text-[#F4F2EE] transition-colors whitespace-nowrap shrink-0"
            >
              Your Pass
            </button>
          </nav>

          <div className="flex items-center shrink-0">
            {view === 'guest' ? (
              <button
                type="button"
                onClick={() => navigateToGuestSection('#your-pass')}
                className="px-4 py-2 text-xs font-semibold bg-amber-500 text-[#0B0C0E] rounded-lg hover:bg-amber-400 transition-colors whitespace-nowrap shrink-0"
              >
                {myRegistration?.approvalStatus === 'approved' ? 'View Pass' : 'Register & Pay'}
              </button>
            ) : (
              <button
                type="button"
                onClick={() => switchView('guest')}
                className="px-4 py-2 text-xs font-semibold bg-white text-[#0B0C0E] rounded-lg hover:bg-neutral-200 transition-colors whitespace-nowrap shrink-0"
              >
                Guest Portal
              </button>
            )}
          </div>
        </div>
      </header>

      <main className="flex-1 max-w-[1200px] w-full mx-auto px-5 sm:px-8 pt-6">
        {view === 'guest' ? (
          <GuestPortal
            user={user}
            authReady={authReady}
            party={party}
            paymentConfig={paymentConfig}
            cafePhotos={cafePhotos}
            confirmedGuests={confirmedGuests}
            myRegistration={myRegistration}
            registrationLoading={registrationLoading}
            onSignIn={handleSignIn}
            onSignOut={handleSignOut}
          />
        ) : (
          <OrganizerDashboard
            user={user}
            authReady={authReady}
            party={party}
            paymentConfig={paymentConfig}
            cafePhotos={cafePhotos}
            onSignIn={handleSignIn}
            onSignOut={handleSignOut}
            onBackToGuest={() => switchView('guest')}
          />
        )}
      </main>

      <footer className="border-t border-white/10 py-6 mt-auto">
        <div className="max-w-[1200px] mx-auto px-5 sm:px-8 flex flex-col sm:flex-row items-center justify-between gap-3 text-xs text-[#8D929C]">
          <span>GuestPass · Private Event Guest List</span>
          <div className="flex items-center gap-5">
            <button
              type="button"
              onClick={() => switchView('guest')}
              className="hover:text-[#F4F2EE] transition-colors"
            >
              Guest Portal
            </button>
            <button
              type="button"
              onClick={() => switchView('organizer')}
              className="hover:text-[#F4F2EE] transition-colors"
            >
              Host Access
            </button>
          </div>
        </div>
      </footer>
    </div>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <AppShell />
    </ErrorBoundary>
  );
}
