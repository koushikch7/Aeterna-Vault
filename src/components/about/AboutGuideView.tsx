import React, { useState } from 'react';
import { motion } from 'motion/react';
import {
  ArrowRight,
  BellRing,
  BookOpen,
  CheckCircle2,
  Clock,
  FileKey2,
  FileText,
  Flame,
  HeartPulse,
  HelpCircle,
  KeyRound,
  Lock,
  Mail,
  Scale,
  ShieldCheck,
  SlidersHorizontal,
  UserCheck,
  Users,
} from 'lucide-react';
import type { AppSection } from '../../types/vault';
import { AeternaLogo, EASE_OUT_EXPO } from '../visuals/VaultInfographics';

interface AboutGuideViewProps {
  onNavigateSection?: (section: AppSection) => void;
  onBack?: () => void;
}

type GuideTab = 'features' | 'owner' | 'nominee' | 'faq';

const USER_JOURNEY_STEPS = [
  {
    step: '01',
    icon: Lock,
    title: 'Lock Your Important Records',
    description:
      'Store wills, property deeds, bank PINs, crypto recovery phrases, private letters, and final instructions. Your browser locks every record with your Master Passphrase before anything is saved.',
  },
  {
    step: '02',
    icon: Users,
    title: 'Invite People You Trust',
    description:
      'Add family members, close friends, or your estate attorney as Nominees. Each person generates their own private digital keyfile so no single person can peek into your vault alone.',
  },
  {
    step: '03',
    icon: SlidersHorizontal,
    title: 'Choose Your Rules & Recipients',
    description:
      'Decide how long the vault waits if you go quiet (for example, 30 days), how many nominees must agree before release, and exactly who receives each individual document or letter.',
  },
  {
    step: '04',
    icon: HeartPulse,
    title: 'Stay Protected with Check-Ins & Veto',
    description:
      'Every time you log in, your timer resets automatically. Before nominees are ever notified, three private reminders go to you first—and you always have a final Veto Window to cancel any claim.',
  },
];

const VAULT_ITEM_TYPES = [
  {
    icon: KeyRound,
    title: 'Secrets & Credentials',
    summary:
      'Store bank vault codes, hardware wallet recovery phrases, brokerage logins, and password manager emergency keys with masked fields and one-click copy.',
  },
  {
    icon: FileText,
    title: 'Legal & Estate Documents',
    summary:
      'Attach PDFs or images up to 25 MB—such as signed wills, property deeds, insurance policies, and medical directives—previewed safely inside your browser.',
  },
  {
    icon: BookOpen,
    title: 'Private Notes & Instructions',
    summary:
      'Write clear personal letters, memorial wishes, pet care guides, or step-by-step instructions to help your family handle practical matters calmly.',
  },
  {
    icon: Flame,
    title: 'Sealed Confessions (Burn-After-Read)',
    summary:
      'Save sensitive final statements or one-time messages that can be shared via a private link and permanently self-destruct immediately after being read once.',
  },
];

const DELIVERY_OPTIONS = [
  {
    title: 'Specific Trusted Nominees',
    detail:
      'Send sensitive items only to selected people—for example, share your property deed only with your spouse and attorney.',
  },
  {
    title: 'All Policy Nominees',
    detail:
      'Share family-wide documents like your Last Will & Testament with every verified custodian assigned to that policy.',
  },
  {
    title: 'External Email Contacts',
    detail:
      'Dispatch non-custodian notices—such as memorial wishes or care instructions—to extended family or friends who do not need vault accounts.',
  },
  {
    title: 'One-Time Public Reveal Link',
    detail:
      'Publish a final letter or statement behind a dedicated link with optional Burn-After-Read protection so it disappears forever after the first view.',
  },
];

const QUORUM_OPTIONS = [
  {
    label: 'Unanimous (All Nominees)',
    useCase: 'Best for high-trust pairs (such as Spouse + Attorney) where every single custodian must agree before anything opens.',
  },
  {
    label: 'Percentage Majority (Default 75%)',
    useCase: 'Ideal for families of 3 to 5 nominees—for example, requiring 3 out of 4 nominees to approve so one unreachable person does not block your family.',
  },
  {
    label: 'Custom Number (K-of-N)',
    useCase: 'Pick an exact number of approvals required (such as any 2 out of 4 custodians) to match your personal estate plan.',
  },
];

const OWNER_GUIDE_STEPS = [
  {
    title: '1. Create a Strong Master Passphrase You Can Remember',
    body: 'Choose a memorable 4–5 word phrase. Because Aeterna Vault cannot read or reset your passphrase, write a backup copy on paper and store it in a physical home safe or bank deposit box.',
  },
  {
    title: '2. Add Your Essential Vault Records',
    body: 'Open the Vault tab and click "New Encrypted Item." Organize your life essentials across Secrets, Legal Documents, Private Notes, and Sealed Confessions. You can edit or inspect the locked proof of any item anytime.',
  },
  {
    title: '3. Add & Verify Your Trusted Nominees',
    body: 'Open the Nominees tab and add each trusted contact. Help them complete their one-time key setup and download their encrypted Recovery Keyfile so they can store it safely alongside their own important papers.',
  },
  {
    title: '4. Configure Release Policies & Per-Item Routing',
    body: 'In Release Policies, set your inactivity period (default 30 days), reminder spacing (default every 7 days), approval rule (default 75% quorum), and Veto cooling-off grace period (default 7 days). Then assign who receives each item.',
  },
  {
    title: '5. Keep Your Vault Active Effortlessly',
    body: 'Simply unlocking your vault automatically checks you in and refreshes all timers. You can also click "Check In Now" in the top bar at any time. If an escalation ever starts while you were traveling, click the red "I Am Alive — Veto & Reset" button to cancel it immediately.',
  },
  {
    title: '6. Practice Safely with the Escalation Time-Machine',
    body: 'Use the collapsible Time-Machine bar at the bottom of the screen to fast-forward days, preview how alerts fire, and test how your nominees experience the Claim Portal without risking real data.',
  },
];

const NOMINEE_GUIDE_STEPS = [
  {
    title: '1. Save Your Recovery Keyfile Safely',
    body: 'When invited by the vault owner, choose a personal recovery passphrase and download your Aeterna Nominee Keyfile. Keep that file and passphrase somewhere safe—you will only need them if an estate claim is opened.',
  },
  {
    title: '2. Wait for an Official Release Trigger',
    body: 'Nominees cannot browse or open the vault while the owner is active. The system only contacts nominees after the owner misses their inactivity window and all three private owner warnings go unanswered.',
  },
  {
    title: '3. Submit Proof & Signed Attestation',
    body: 'In the Claim Portal, any assigned nominee can initiate a claim by uploading official supporting documentation (such as a death or medical incapacitation certificate) and signing a legal attestation.',
  },
  {
    title: '4. Review & Approve with Fellow Custodians',
    body: 'Other assigned nominees review the submitted proof and cast their Approve or Reject decision. Approving unlocks your individual shared key piece using your Recovery Keyfile passphrase.',
  },
  {
    title: '5. Cooling-Off Window & Accessing Released Items',
    body: 'Once enough nominees approve, a final Owner Veto Window (default 7 days) begins as one last safeguard. When that window finishes uncontested, only the items specifically routed to you become readable and downloadable.',
  },
];

const FAQ_ITEMS = [
  {
    q: 'Can the Aeterna Vault server or administrator read my documents or passwords?',
    a: 'No. Everything is locked inside your browser using your Master Passphrase before it ever reaches the server. Only scrambled data is stored in the database, so neither the server host nor administrators can see your titles, notes, or files.',
  },
  {
    q: 'What happens if I go on a long vacation and forget to check in?',
    a: 'Your vault never releases anything overnight. After your chosen inactivity period (for example, 30 days), the system sends three separate reminders spaced days apart directly to you. Even if nominees later submit a claim, you still receive an urgent Veto alert and a 7-day grace window—logging in once cancels everything immediately.',
  },
  {
    q: 'Can one nominee secretly unlock my vault on their own?',
    a: 'No. When you set a multi-person approval rule (such as 3 out of 4 nominees), the unlock key is split mathematically across your custodians. Fewer than the required number of nominees literally cannot unlock a single record.',
  },
  {
    q: 'What if I forget my Master Passphrase?',
    a: 'Because Aeterna Vault never stores or sees your passphrase, we cannot recover or reset it for you. We strongly recommend writing your Master Passphrase on paper and keeping it in a locked physical safe.',
  },
  {
    q: 'What does "Burn After Read" mean for Sealed Confessions?',
    a: 'If you enable Burn After Read on a one-time public link, the message can be opened and read exactly once after release. Immediately after it is viewed, the locked content is permanently erased so it can never be opened again.',
  },
];

export function AboutGuideView({ onNavigateSection, onBack }: AboutGuideViewProps) {
  const [activeTab, setActiveTab] = useState<GuideTab>('features');

  const tabs: Array<{ id: GuideTab; label: string }> = [
    { id: 'features', label: 'Features & Options' },
    { id: 'owner', label: 'Owner User Guide' },
    { id: 'nominee', label: 'Nominee & Family Guide' },
    { id: 'faq', label: 'Common Questions & License' },
  ];

  return (
    <div className="space-y-8">
      {/* Page Header */}
      <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4">
        <div className="space-y-2 max-w-3xl">
          <div className="flex items-center gap-2.5">
            <AeternaLogo className="w-7 h-7 shrink-0" />
            <h1 className="text-2xl font-semibold tracking-tight text-slate-950 font-[var(--font-display)]">
              About Aeterna Vault &amp; User Guide
            </h1>
          </div>
          <p className="text-sm text-slate-600 leading-relaxed">
            Aeterna Vault is a private digital legacy safe built for individuals and families. It keeps
            your most important passwords, legal deeds, wills, and personal letters locked away while you
            are active—and ensures they reach the right loved ones safely if the unexpected ever happens.
          </p>
        </div>

        {onBack ? (
          <button
            type="button"
            onClick={onBack}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium rounded-md border border-slate-300 bg-white text-slate-800 hover:bg-slate-50 transition-colors cursor-pointer whitespace-nowrap shrink-0 self-start"
          >
            Back to Sign In
          </button>
        ) : (
          onNavigateSection && (
            <button
              type="button"
              onClick={() => onNavigateSection('vault')}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium rounded-md bg-slate-900 text-white hover:bg-slate-800 transition-colors cursor-pointer whitespace-nowrap shrink-0 self-start"
            >
              Open My Vault
              <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
            </button>
          )
        )}
      </div>

      {/* Plain-Language Privacy Promise Banner */}
      <div className="border border-slate-200 bg-slate-50 rounded-lg p-6 grid grid-cols-1 md:grid-cols-3 gap-6">
        <div className="space-y-1.5">
          <div className="flex items-center gap-2 text-slate-900 font-semibold text-sm">
            <ShieldCheck className="w-4 h-4 text-blue-700 shrink-0" aria-hidden="true" />
            Private by Design
          </div>
          <p className="text-xs text-slate-600 leading-relaxed">
            Your records are locked right inside your own browser before they are saved. Nobody—not even
            the server administrator—can read your files, notes, or passwords.
          </p>
        </div>
        <div className="space-y-1.5">
          <div className="flex items-center gap-2 text-slate-900 font-semibold text-sm">
            <Scale className="w-4 h-4 text-blue-700 shrink-0" aria-hidden="true" />
            Group Agreement Protection
          </div>
          <p className="text-xs text-slate-600 leading-relaxed">
            No single family member or custodian can unlock your vault on their own. Release requires
            proof plus agreement from the number of trusted nominees you choose.
          </p>
        </div>
        <div className="space-y-1.5">
          <div className="flex items-center gap-2 text-slate-900 font-semibold text-sm">
            <BellRing className="w-4 h-4 text-blue-700 shrink-0" aria-hidden="true" />
            Built-In Veto Safety Net
          </div>
          <p className="text-xs text-slate-600 leading-relaxed">
            Three private check-in reminders reach you before anyone else is notified, followed by a
            cooling-off grace period where a single login cancels everything.
          </p>
        </div>
      </div>

      {/* 4-Step Everyday User Flow */}
      <section aria-labelledby="how-it-works-heading" className="space-y-4">
        <div>
          <h2 id="how-it-works-heading" className="text-base font-semibold text-slate-950">
            How Aeterna Vault Works — Step by Step
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Four simple stages from setting up your personal safe to ensuring peace of mind for your loved ones.
          </p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
          {USER_JOURNEY_STEPS.map((item) => {
            const Icon = item.icon;
            return (
              <div
                key={item.step}
                className="border border-slate-200 bg-white rounded-lg p-5 flex flex-col justify-between gap-4"
              >
                <div className="space-y-3">
                  <div className="flex items-center justify-between">
                    <span className="w-8 h-8 rounded-md bg-slate-100 border border-slate-200 flex items-center justify-center text-blue-700">
                      <Icon className="w-4 h-4" aria-hidden="true" />
                    </span>
                    <span className="text-xs font-mono text-slate-400 font-semibold">
                      STEP {item.step}
                    </span>
                  </div>
                  <h3 className="text-sm font-semibold text-slate-900">{item.title}</h3>
                  <p className="text-xs text-slate-600 leading-relaxed">{item.description}</p>
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {/* Interactive Detailed Guide Tabs */}
      <section aria-label="Detailed User Guide" className="space-y-5">
        <div
          role="tablist"
          aria-label="Guide sections"
          className="inline-flex flex-wrap items-center gap-1 p-1 bg-slate-100 border border-slate-200 rounded-md"
        >
          {tabs.map((tab) => {
            const selected = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                role="tab"
                type="button"
                aria-selected={selected}
                onClick={() => setActiveTab(tab.id)}
                className={`relative px-3.5 py-2 text-xs font-medium rounded cursor-pointer whitespace-nowrap transition-colors ${
                  selected ? 'text-slate-950' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {selected && (
                  <motion.span
                    layoutId="about-guide-tab"
                    transition={{ duration: 0.18, ease: EASE_OUT_EXPO }}
                    className="absolute inset-0 bg-white border border-slate-200 shadow-2xs rounded"
                  />
                )}
                <span className="relative z-10">{tab.label}</span>
              </button>
            );
          })}
        </div>

        {/* Tab 1: Features & Options */}
        {activeTab === 'features' && (
          <div className="space-y-6">
            <div className="space-y-3">
              <h3 className="text-sm font-semibold text-slate-900">
                What You Can Store in Your Vault
              </h3>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {VAULT_ITEM_TYPES.map((item) => {
                  const Icon = item.icon;
                  return (
                    <div
                      key={item.title}
                      className="border border-slate-200 bg-white rounded-lg p-5 flex items-start gap-3.5"
                    >
                      <span className="w-8 h-8 rounded-md bg-blue-50 border border-blue-100 flex items-center justify-center text-blue-700 shrink-0 mt-0.5">
                        <Icon className="w-4 h-4" aria-hidden="true" />
                      </span>
                      <div className="space-y-1">
                        <h4 className="text-sm font-semibold text-slate-900">{item.title}</h4>
                        <p className="text-xs text-slate-600 leading-relaxed">{item.summary}</p>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
              {/* Delivery Routing Options */}
              <div className="border border-slate-200 bg-white rounded-lg p-5 space-y-4">
                <div className="flex items-center gap-2">
                  <Mail className="w-4 h-4 text-blue-700" aria-hidden="true" />
                  <h3 className="text-sm font-semibold text-slate-900">
                    Flexible Delivery Options (Per Item)
                  </h3>
                </div>
                <div className="divide-y divide-slate-100">
                  {DELIVERY_OPTIONS.map((opt) => (
                    <div key={opt.title} className="py-3 first:pt-0 last:pb-0 space-y-1">
                      <p className="text-xs font-semibold text-slate-900">{opt.title}</p>
                      <p className="text-xs text-slate-600 leading-relaxed">{opt.detail}</p>
                    </div>
                  ))}
                </div>
              </div>

              {/* Approval / Quorum Options */}
              <div className="border border-slate-200 bg-white rounded-lg p-5 space-y-4">
                <div className="flex items-center gap-2">
                  <UserCheck className="w-4 h-4 text-blue-700" aria-hidden="true" />
                  <h3 className="text-sm font-semibold text-slate-900">
                    Trusted Approval (Quorum) Choices
                  </h3>
                </div>
                <div className="divide-y divide-slate-100">
                  {QUORUM_OPTIONS.map((q) => (
                    <div key={q.label} className="py-3 first:pt-0 last:pb-0 space-y-1">
                      <p className="text-xs font-semibold text-slate-900">{q.label}</p>
                      <p className="text-xs text-slate-600 leading-relaxed">{q.useCase}</p>
                    </div>
                  ))}
                </div>
                <div className="pt-2 border-t border-slate-100 flex items-center gap-2 text-xs text-slate-500">
                  <Clock className="w-3.5 h-3.5 text-slate-400 shrink-0" aria-hidden="true" />
                  <span>
                    Every policy also includes a complete activity log so your family has a clear,
                    tamper-evident record of every alert, approval, and check-in.
                  </span>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* Tab 2: Vault Owner User Guide */}
        {activeTab === 'owner' && (
          <div className="border border-slate-200 bg-white rounded-lg divide-y divide-slate-200">
            {OWNER_GUIDE_STEPS.map((step) => (
              <div key={step.title} className="p-5 flex items-start gap-3.5">
                <CheckCircle2
                  className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5"
                  aria-hidden="true"
                />
                <div className="space-y-1">
                  <h3 className="text-sm font-semibold text-slate-900">{step.title}</h3>
                  <p className="text-xs text-slate-600 leading-relaxed">{step.body}</p>
                </div>
              </div>
            ))}
            {onNavigateSection && (
              <div className="p-5 bg-slate-50 flex flex-wrap items-center justify-between gap-3 rounded-b-lg">
                <p className="text-xs text-slate-600">
                  Ready to set up your vault? Jump straight into any workspace section:
                </p>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => onNavigateSection('vault')}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md border border-slate-300 bg-white text-slate-800 hover:border-blue-600 hover:text-blue-700 cursor-pointer"
                  >
                    <FileKey2 className="w-3.5 h-3.5" aria-hidden="true" />
                    Go to Vault
                  </button>
                  <button
                    type="button"
                    onClick={() => onNavigateSection('nominees')}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md border border-slate-300 bg-white text-slate-800 hover:border-blue-600 hover:text-blue-700 cursor-pointer"
                  >
                    <Users className="w-3.5 h-3.5" aria-hidden="true" />
                    Manage Nominees
                  </button>
                  <button
                    type="button"
                    onClick={() => onNavigateSection('policies')}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md border border-slate-300 bg-white text-slate-800 hover:border-blue-600 hover:text-blue-700 cursor-pointer"
                  >
                    <SlidersHorizontal className="w-3.5 h-3.5" aria-hidden="true" />
                    Configure Policies
                  </button>
                </div>
              </div>
            )}
          </div>
        )}

        {/* Tab 3: Nominee & Family Guide */}
        {activeTab === 'nominee' && (
          <div className="border border-slate-200 bg-white rounded-lg divide-y divide-slate-200">
            {NOMINEE_GUIDE_STEPS.map((step) => (
              <div key={step.title} className="p-5 flex items-start gap-3.5">
                <UserCheck
                  className="w-4 h-4 text-blue-700 shrink-0 mt-0.5"
                  aria-hidden="true"
                />
                <div className="space-y-1">
                  <h3 className="text-sm font-semibold text-slate-900">{step.title}</h3>
                  <p className="text-xs text-slate-600 leading-relaxed">{step.body}</p>
                </div>
              </div>
            ))}
            {onNavigateSection && (
              <div className="p-5 bg-slate-50 flex flex-wrap items-center justify-between gap-3 rounded-b-lg">
                <p className="text-xs text-slate-600">
                  Want to see what your family experiences during a release?
                </p>
                <button
                  type="button"
                  onClick={() => onNavigateSection('claims')}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md border border-slate-300 bg-white text-slate-800 hover:border-blue-600 hover:text-blue-700 cursor-pointer"
                >
                  <Scale className="w-3.5 h-3.5" aria-hidden="true" />
                  Preview Claim Portal
                </button>
              </div>
            )}
          </div>
        )}

        {/* Tab 4: Common Questions & License */}
        {activeTab === 'faq' && (
          <div className="space-y-5">
            <div className="border border-slate-200 bg-white rounded-lg divide-y divide-slate-200">
              {FAQ_ITEMS.map((item) => (
                <div key={item.q} className="p-5 space-y-1.5">
                  <h3 className="text-sm font-semibold text-slate-900 flex items-start gap-2">
                    <HelpCircle
                      className="w-4 h-4 text-blue-700 shrink-0 mt-0.5"
                      aria-hidden="true"
                    />
                    <span>{item.q}</span>
                  </h3>
                  <p className="text-xs text-slate-600 leading-relaxed pl-6">{item.a}</p>
                </div>
              ))}
            </div>

            {/* Licensing & Attribution */}
            <div className="border border-slate-200 bg-slate-50 rounded-lg p-5 space-y-2">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-700">
                Usage Terms &amp; Licensing
              </h3>
              <p className="text-xs text-slate-600 leading-relaxed">
                <strong>Aeterna Vault</strong> is published under the{' '}
                <strong>Aeterna Vault Source-Available Personal-Use License</strong>. Individuals may
                use this application strictly <strong>as-is for personal, non-commercial purposes</strong>.
                Any customization, modification, white-labeling, redistribution, or commercial use
                requires <strong>prior written approval</strong> from the author (
                <span className="font-mono text-slate-800">koushik.ch7@gmail.com</span>).
              </p>
            </div>
          </div>
        )}
      </section>
    </div>
  );
}
