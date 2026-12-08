
/**
 * Livermore Wallet Engine
 *
 * All monetary values are stored as integer paise.
 * 100 paise = 1 Indian rupee.
 *
 * Pure TypeScript: no React, browser APIs or external dependencies.
 */

export type InvestorLevel =
  | 'beginner'
  | 'intermediate'
  | 'standard'
  | 'advanced'
  | 'master'
  | 'institutional'

export interface InvestorProfile {
  level: InvestorLevel
  label: string
  startingCapitalRupees: number
}

export const INVESTOR_PROFILES: Record<
  InvestorLevel,
  InvestorProfile
> = {
  beginner: {
    level: 'beginner',
    label: 'Beginner Investor',
    startingCapitalRupees: 100_000,
  },
  intermediate: {
    level: 'intermediate',
    label: 'Intermediate Investor',
    startingCapitalRupees: 500_000,
  },
  standard: {
    level: 'standard',
    label: 'Standard Investor',
    startingCapitalRupees: 1_000_000,
  },
  advanced: {
    level: 'advanced',
    label: 'Advanced Investor',
    startingCapitalRupees: 2_500_000,
  },
  master: {
    level: 'master',
    label: 'Master Investor',
    startingCapitalRupees: 10_000_000,
  },
  institutional: {
    level: 'institutional',
    label: 'Institutional Investor',
    startingCapitalRupees: 50_000_000,
  },
}

export const PAISE_PER_RUPEE = 100

export interface Wallet {
  investorLevel: InvestorLevel

  /** Initial capital selected when creating the game. */
  startingCapitalPaise: number

  /** Total cash currently owned by the wallet. */
  cashBalancePaise: number

  /** Cash temporarily locked for pending orders. */
  reservedCashPaise: number
}

/** Available cash excludes money reserved for pending orders. */
export function getAvailableCash(wallet: Wallet): number {
  return wallet.cashBalancePaise - wallet.reservedCashPaise
}

function validateAmount(amountPaise: number): void {
  if (!Number.isSafeInteger(amountPaise) || amountPaise <= 0) {
    throw new RangeError(
      'Amount must be a positive safe integer in paise',
    )
  }
}

function validateAddition(
  current: number,
  amount: number,
): void {
  if (!Number.isSafeInteger(current + amount)) {
    throw new RangeError('Wallet balance exceeds safe integer limits')
  }
}

/** Create a wallet using one of the six predefined investor profiles. */
export function createWallet(level: InvestorLevel): Wallet {
  const profile = INVESTOR_PROFILES[level]

  if (!profile) {
    throw new Error(`Unknown investor level: ${String(level)}`)
  }

  const startingCapitalPaise =
    profile.startingCapitalRupees * PAISE_PER_RUPEE

  return {
    investorLevel: level,
    startingCapitalPaise,
    cashBalancePaise: startingCapitalPaise,
    reservedCashPaise: 0,
  }
}

/** Add virtual cash to the wallet. */
export function depositCash(
  wallet: Wallet,
  amountPaise: number,
): Wallet {
  validateAmount(amountPaise)
  validateAddition(wallet.cashBalancePaise, amountPaise)

  return {
    ...wallet,
    cashBalancePaise: wallet.cashBalancePaise + amountPaise,
  }
}

/**
 * Withdraw available cash.
 * Reserved funds cannot be withdrawn.
 */
export function withdrawCash(
  wallet: Wallet,
  amountPaise: number,
): Wallet {
  validateAmount(amountPaise)

  if (amountPaise > getAvailableCash(wallet)) {
    throw new Error('Insufficient available cash for withdrawal')
  }

  return {
    ...wallet,
    cashBalancePaise: wallet.cashBalancePaise - amountPaise,
  }
}

/**
 * Reserve available cash for a pending order.
 * Total cash stays the same; available cash decreases.
 */
export function reserveCash(
  wallet: Wallet,
  amountPaise: number,
): Wallet {
  validateAmount(amountPaise)

  if (amountPaise > getAvailableCash(wallet)) {
    throw new Error('Insufficient available cash to reserve')
  }

  return {
    ...wallet,
    reservedCashPaise: wallet.reservedCashPaise + amountPaise,
  }
}

/** Release reserved cash back into available cash. */
export function releaseReservedCash(
  wallet: Wallet,
  amountPaise: number,
): Wallet {
  validateAmount(amountPaise)

  if (amountPaise > wallet.reservedCashPaise) {
    throw new Error('Cannot release more cash than is reserved')
  }

  return {
    ...wallet,
    reservedCashPaise: wallet.reservedCashPaise - amountPaise,
  }
}

/**
 * Spend reserved cash when an order is executed.
 * Both total cash and reserved cash decrease.
 */
export function spendReservedCash(
  wallet: Wallet,
  amountPaise: number,
): Wallet {
  validateAmount(amountPaise)

  if (amountPaise > wallet.reservedCashPaise) {
    throw new Error('Insufficient reserved cash')
  }

  return {
    ...wallet,
    cashBalancePaise: wallet.cashBalancePaise - amountPaise,
    reservedCashPaise: wallet.reservedCashPaise - amountPaise,
  }
}

/** Credit cash, for example when a sell order is executed. */
export function creditCash(
  wallet: Wallet,
  amountPaise: number,
): Wallet {
  validateAmount(amountPaise)
  validateAddition(wallet.cashBalancePaise, amountPaise)

  return {
    ...wallet,
    cashBalancePaise: wallet.cashBalancePaise + amountPaise,
  }
}

/** Validate a wallet loaded from a save file. */
export function assertValidWallet(
  value: unknown,
): asserts value is Wallet {
  if (!value || typeof value !== 'object') {
    throw new TypeError('Wallet must be an object')
  }

  const wallet = value as Partial<Wallet>

  if (
    typeof wallet.investorLevel !== 'string' ||
    !(wallet.investorLevel in INVESTOR_PROFILES)
  ) {
    throw new TypeError('Invalid investor level')
  }

  const profile = INVESTOR_PROFILES[wallet.investorLevel as InvestorLevel]

  const monetaryFields = [
    wallet.startingCapitalPaise,
    wallet.cashBalancePaise,
    wallet.reservedCashPaise,
  ]

  if (
    monetaryFields.some(
      (amount) =>
        typeof amount !== 'number' ||
        !Number.isSafeInteger(amount) ||
        amount < 0,
    )
  ) {
    throw new TypeError('Wallet monetary values must be non-negative safe integers')
  }

  if (
    wallet.startingCapitalPaise !==
    profile.startingCapitalRupees * PAISE_PER_RUPEE
  ) {
    throw new Error('Wallet starting capital does not match investor profile')
  }

  if (wallet.reservedCashPaise! > wallet.cashBalancePaise!) {
    throw new Error('Reserved cash cannot exceed total cash')
  }
}
