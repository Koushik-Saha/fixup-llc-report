import { PrismaClient } from '@prisma/client'
import bcrypt from 'bcryptjs'

const prisma = new PrismaClient()
function requireEnvPassword(name: string): string { const v = process.env[name]; if (!v || v.length < 12) throw new Error(`${name} env var (min 12 chars) is required`); return v }


async function main() {
  const adminPassword = await bcrypt.hash(requireEnvPassword('SEED_PASSWORD'), 10)
  const staffPassword = await bcrypt.hash(requireEnvPassword('SEED_PASSWORD'), 10)

  // Seed Company first
  const company = await prisma.company.upsert({
    where: { subdomain: 'fixitup' },
    update: {},
    create: {
      name: 'FixItUp Core',
      subdomain: 'fixitup',
    }
  })

  // Seed Super Admin
  const admin = await prisma.user.upsert({
    where: { email: 'admin@fixitup.com' },
    update: {},
    create: {
      company_id: company.id,
      email: 'admin@fixitup.com',
      name: 'Super Admin',
      password_hash: adminPassword,
      role: 'Admin',
      status: 'Active',
    },
  })

  // Seed Ghost Admin
  const ghostAdmin = await prisma.user.upsert({
    where: { email: 'koushik@freedomshippingllc.com' },
    update: {},
    create: {
      company_id: company.id,
      email: 'koushik@freedomshippingllc.com',
      name: 'Koushik Saha',
      password_hash: adminPassword,
      role: 'Admin',
      status: 'Active',
    },
  })

  // Seed Staff User
  const staff = await prisma.user.upsert({
    where: { email: 'staff@fixitup.com' },
    update: {},
    create: {
      company_id: company.id,
      email: 'staff@fixitup.com',
      name: 'John Staff',
      password_hash: staffPassword,
      role: 'Staff',
      status: 'Active',
    },
  })

  // Seed Store
  const store1 = await prisma.store.create({
    data: {
      company_id: company.id,
      name: 'Las Vegas - Store 1',
      address: '123 Casino Drive',
      city: 'Las Vegas',
      state: 'NV',
      zip_code: '89109',
      max_members: 5,
    },
  })

  // Assign staff to store as reporter
  await prisma.storeMember.create({
    data: {
      store_id: store1.id,
      user_id: staff.id,
      is_reporter: true,
      status: 'Active',
    }
  })

  console.log('Seed completed:')
  console.log({ admin: admin.email, ghost: ghostAdmin.email, staff: staff.email, store: store1.name })
}

main()
  .then(async () => {
    await prisma.$disconnect()
  })
  .catch(async (e) => {
    console.error(e)
    await prisma.$disconnect()
    process.exit(1)
  })
