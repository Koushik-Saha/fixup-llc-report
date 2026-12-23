import LegalPage from '@/components/LegalPage'

export const metadata = { title: 'Terms of Service — FixUp' }

export default function TermsPage() {
    return (
        <LegalPage title="Terms of Service">
            <p>These terms govern use of FixUp, a daily sales-reporting service for multi-location
            businesses. By creating a workspace or signing in, you agree to them on behalf of
            yourself and, if you are a company Admin, your company.</p>

            <h2>The service</h2>
            <p>FixUp lets store staff submit daily cash/card reports and lets Admins and Managers
            review reports, expenses, schedules, and summaries across locations. Features may
            change over time; we aim to give notice of material changes through the app or by email.</p>

            <h2>Your responsibilities</h2>
            <ul>
                <li>Keep account credentials private. Each person should have their own account;
                invite staff by email rather than sharing a login.</li>
                <li>Enter accurate figures. FixUp totals and exports reflect what your team enters;
                reviewing reports before relying on them is your responsibility.</li>
                <li>Only invite people who work for your company, and remove access promptly when
                someone leaves.</li>
                <li>Do not misuse the service: no attempting to access another company&apos;s data,
                no uploading unlawful content, and no interfering with the service&apos;s operation.</li>
            </ul>

            <h2>Not accounting or tax advice</h2>
            <p>FixUp is a record-keeping tool. Its summaries and exports (including CSV and
            QuickBooks-format files) are conveniences to help you and your accountant review your
            numbers — they are not bookkeeping, accounting, payroll, or tax advice, and they do
            not replace your own records or professional advice. Verify exported figures before
            filing or paying anything based on them.</p>

            <h2>Your data</h2>
            <p>Your company owns the business data it enters. You grant FixUp permission to store
            and process it solely to provide the service, as described in the
            {' '}<a href="/privacy" className="text-blue-600 hover:underline">Privacy Policy</a> and
            {' '}<a href="/dpa" className="text-blue-600 hover:underline">Data Processing Addendum</a>.
            Admins can export company data and can delete the workspace from within the app.</p>

            <h2>Availability and liability</h2>
            <p>We work to keep FixUp available and your data backed up, but the service is provided
            &quot;as is&quot; without guarantees of uninterrupted operation. To the extent permitted
            by law, FixUp&apos;s liability is limited to the amount you paid for the service in the
            three months before a claim. Nothing in these terms limits liability that cannot be
            limited by law.</p>

            <h2>Ending use</h2>
            <p>You may stop using FixUp at any time; an Admin can delete the company workspace in
            the app, which blocks sign-in for its users. We may suspend or end access for misuse,
            non-payment (where a paid plan applies), or legal requirements, with notice where
            practical.</p>

            <h2>Changes</h2>
            <p>We may update these terms; the date at the top will change and material updates will
            be announced in the app or by email. Continued use after an update means you accept
            the revised terms.</p>
        </LegalPage>
    )
}
