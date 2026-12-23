import Link from 'next/link'

export default function LegalPage({ title, children }: { title: string; children: React.ReactNode }) {
    return (
        <main className="min-h-screen bg-gray-50 py-10 px-4">
            <article className="max-w-3xl mx-auto bg-white rounded-lg shadow p-6 sm:p-10 text-gray-800">
                <p className="text-sm font-bold text-gray-500 mb-1">FixUp</p>
                <h1 className="text-3xl font-bold mb-2">{title}</h1>
                <p className="text-sm text-gray-500 mb-8">Last updated: December 20, 2026</p>
                <div className="space-y-5 text-[15px] leading-relaxed [&_h2]:text-lg [&_h2]:font-semibold [&_h2]:pt-3 [&_ul]:list-disc [&_ul]:pl-6 [&_ul]:space-y-1">
                    {children}
                </div>
                <footer className="mt-10 pt-6 border-t text-sm text-gray-500 flex flex-wrap gap-x-4 gap-y-2">
                    <Link href="/privacy" className="text-blue-600 hover:underline">Privacy Policy</Link>
                    <Link href="/terms" className="text-blue-600 hover:underline">Terms of Service</Link>
                    <Link href="/dpa" className="text-blue-600 hover:underline">Data Processing Addendum</Link>
                    <Link href="/login" className="text-blue-600 hover:underline">Sign in</Link>
                </footer>
            </article>
        </main>
    )
}
