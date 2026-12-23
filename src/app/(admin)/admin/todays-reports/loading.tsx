import { SkeletonCard, SkeletonRow } from "@/components/Skeleton"

export default function Loading() {
    return (
        <div className="space-y-6" aria-busy="true" aria-label="Loading Today's Reports">
            <h2 className="text-2xl font-bold text-gray-800">Today's Reports</h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-6">
                <SkeletonCard />
                <SkeletonCard />
                <SkeletonCard />
                <SkeletonCard />
            </div>
            <div className="bg-white p-6 rounded-lg shadow">
                <SkeletonRow rows={6} />
            </div>
        </div>
    )
}
