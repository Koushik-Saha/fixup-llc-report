import LegalPage from '@/components/LegalPage'

export const metadata = { title: 'Data Processing Addendum — FixUp' }

export default function DpaPage() {
    return (
        <LegalPage title="Data Processing Addendum">
            <p>This addendum describes how FixUp processes personal data on behalf of a company
            that uses the service (the &quot;Customer&quot;). It supplements the
            {' '}<a href="/terms" className="text-blue-600 hover:underline">Terms of Service</a> and
            {' '}<a href="/privacy" className="text-blue-600 hover:underline">Privacy Policy</a>.</p>

            <h2>Roles</h2>
            <p>The Customer is the controller of the personal data it puts into FixUp (for example,
            its staff names, emails, schedules, and payroll figures). FixUp is the processor: we
            process that data only on the Customer&apos;s instructions, which are given by using
            the service, and only to provide, secure, and support it.</p>

            <h2>What is processed</h2>
            <ul>
                <li><strong>People:</strong> the Customer&apos;s Admins, Managers, and Staff.</li>
                <li><strong>Data:</strong> names, email addresses, phone numbers if provided, roles,
                store assignments, schedules, time logs, report submissions, and payroll figures
                the Customer records. Tax IDs, if entered, are stored as last four digits only.</li>
                <li><strong>Duration:</strong> for as long as the Customer&apos;s workspace exists,
                plus a limited retention period after deletion for recovery and legal purposes.</li>
            </ul>

            <h2>Confidentiality and security</h2>
            <p>Access to Customer data is limited to people who need it to operate the service.
            Measures include hashed passwords, expiring single-use invite and reset links,
            optional two-factor authentication, role- and company-scoped access controls, audit
            logging of significant actions, encrypted transport (HTTPS), and regular database
            backups.</p>

            <h2>Sub-processors</h2>
            <p>FixUp uses sub-processors for cloud hosting and database storage, file storage for
            report photos, and transactional email delivery. Each is bound to process data only
            to provide its service. A current list is available from the operator on request, and
            material changes will be announced through the app or by email.</p>

            <h2>Helping the Customer</h2>
            <p>Admins can export the company&apos;s data and delete the workspace directly in the
            app. For other requests from individuals (access, correction, deletion), FixUp will
            reasonably assist the Customer, taking into account the nature of the processing.
            If we become aware of a personal-data breach affecting Customer data, we will notify
            the Customer without undue delay after confirming it.</p>

            <h2>Return and deletion</h2>
            <p>On workspace deletion, sign-in is blocked immediately and pending invites are
            revoked. Data is then removed after the limited retention period described above,
            except where law requires keeping it longer. Admins should export anything they need
            before deleting.</p>
        </LegalPage>
    )
}
