import LegalPage from '@/components/LegalPage'

export const metadata = { title: 'Privacy Policy — FixUp' }

export default function PrivacyPage() {
    return (
        <LegalPage title="Privacy Policy">
            <p>FixUp is a daily sales-reporting tool for businesses with one or more store
            locations. This policy explains, in plain terms, what information the service
            stores and why. It is written for the business owners and staff who use FixUp.</p>

            <h2>What we store</h2>
            <ul>
                <li><strong>Account details:</strong> name, email address, phone number (if provided),
                role (Admin, Manager, or Staff), and a securely hashed password. We never store
                your plain-text password.</li>
                <li><strong>Business data your company enters:</strong> store names and addresses,
                daily reports (cash and card totals, expenses, payouts, notes, and any photos
                attached to a report), store expenses, schedules, time logs, inventory counts,
                and payroll figures your Admin records.</li>
                <li><strong>Activity logs:</strong> who signed in and who created, edited, exported,
                or deleted records, so a company can audit changes to its own data.</li>
                <li><strong>Payroll identifiers:</strong> if your Admin records a tax classification,
                only the last four digits of any tax ID are kept.</li>
            </ul>

            <h2>How it is used</h2>
            <p>Your data is used only to run the service for your company: showing reports,
            sending reminders and invite or password-reset emails, and producing the exports
            your Admin requests. Each company&apos;s data is separated from every other
            company&apos;s, and staff only see the stores they are assigned to. We do not sell
            personal information, and we do not use your business data for advertising.</p>

            <h2>Service providers</h2>
            <p>FixUp relies on a small number of providers to operate: cloud hosting and database
            storage, file storage for report photos, and an email delivery provider for invites,
            reminders, and password resets. These providers process data only to provide those
            services. See our <a href="/dpa" className="text-blue-600 hover:underline">Data
            Processing Addendum</a> for details.</p>

            <h2>Your choices</h2>
            <ul>
                <li>A company Admin can export the company&apos;s data (stores, users, reports, and
                expenses) at any time from the Data &amp; Exports page.</li>
                <li>A company Admin can delete the company workspace. Deletion immediately blocks
                sign-in for the company&apos;s users; the underlying records are retained for a
                limited period for recovery and legal purposes, then removed.</li>
                <li>Individual staff should contact their company Admin to correct or remove their
                account details, since the company controls its workspace.</li>
            </ul>

            <h2>Security</h2>
            <p>Passwords are hashed, invite and password-reset links expire and can be used once,
            two-factor authentication is available for Admin accounts, and access is limited by
            role and company. No system is perfectly secure, so please use a strong, unique
            password and enable two-factor authentication where offered.</p>

            <h2>Contact</h2>
            <p>Questions about this policy or your data: contact the FixUp operator through the
            support channel provided with your account, or ask your company Admin to raise it.
            We will update this page when the policy changes and note the date above.</p>
        </LegalPage>
    )
}
