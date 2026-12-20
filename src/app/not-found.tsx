import Link from "next/link"

export default function NotFound() {
    return (
        <main className="flex min-h-[100dvh] items-center justify-center bg-gray-100 px-4 py-12">
            <div className="w-full max-w-md rounded-2xl bg-white p-8 text-center shadow">
                <p className="text-sm font-bold uppercase tracking-widest text-gray-600">FixUp</p>
                <h1 className="mt-3 text-5xl font-black text-gray-900">404</h1>
                <h2 className="mt-2 text-xl font-bold text-gray-900">Page not found</h2>
                <p className="mt-2 text-sm text-gray-600">
                    This page doesn&apos;t exist or may have moved. Check the link, or head back to your dashboard.
                </p>
                <div className="mt-6 flex flex-col gap-2 sm:flex-row sm:justify-center">
                    <Link
                        href="/admin/dashboard"
                        className="rounded-lg bg-gray-900 px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-gray-700"
                    >
                        Go to dashboard
                    </Link>
                    <Link
                        href="/"
                        className="rounded-lg border border-gray-300 px-4 py-2.5 text-sm font-semibold text-gray-800 transition hover:bg-gray-50"
                    >
                        Go to home
                    </Link>
                </div>
            </div>
        </main>
    )
}
