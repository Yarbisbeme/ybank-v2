'use server'

import { createSupabaseClient } from '@/lib/supabase/createServerClient'
import { SmartRateResult, Operation } from '@/types/index'
import { getServerEnv } from '@/shared/config/env'

const DEFAULT_API_URL = 'https://open.er-api.com/v6/latest/USD';

/**
 * Today's market rate (DOP per USD), or null when it cannot be read. There is no fixed fallback:
 * a made-up rate would show approximate totals as if they were real, so callers treat null as
 * "no rate" (show currencies apart, ask the person for the receipt's rate). Owner's decision,
 * 2026-11-30.
 */
async function fetchMarketRate(): Promise<number | null> {
  try {
    const url = getServerEnv().RATES_API_URL ?? DEFAULT_API_URL;
    // Revalidated hourly.
    const response = await fetch(url, { next: { revalidate: 3600 } });
    if (!response.ok) throw new Error(`Rates API answered ${response.status}`);
    const data = await response.json();
    const rate = Number(data?.rates?.DOP);
    return Number.isFinite(rate) && rate > 0 ? rate : null;
  } catch (error) {
    console.warn('Exchange rate unavailable:', error);
    return null;
  }
}

export async function getSmartRate(institutionId: string, type: Operation): Promise<SmartRateResult | null> {
    const supabase = await createSupabaseClient()

    const [marketRate, { data: bank, error }] = await Promise.all([
      fetchMarketRate(),
      supabase
        .from('institutions')
        .select('name, exchange_rate_adjustment, exchange_rate_buy_adjustment')
        .eq('id', institutionId)
        .single()
    ]);

    if (error || !bank) {
        console.error('Error fetching bank info:', error)
        return null
    }
    if (marketRate === null) {
        return null
    }

    // 💡 FIX CRÍTICO: Convertimos los strings de la BD a Números reales
    const sellSpread = Number(bank.exchange_rate_adjustment) || 0;
    const buySpread = Number(bank.exchange_rate_buy_adjustment) || 0;

    let finalRate = 0;
    let margin = 0;

    if (type === Operation.SELL) {
        // Tasa de Venta (El banco te vende USD a un precio más caro)
        margin = sellSpread; 
        finalRate = marketRate + margin;
    } else {
        // Tasa de Compra (El banco te compra tus USD a un precio más barato)
        margin = buySpread; 
        finalRate = marketRate - margin;
    }

    return {
        rate: Number(finalRate.toFixed(2)),
        baseRate: Number(marketRate.toFixed(4)),
        margin,
        operation: type,
        institutionName: bank.name
    };
}