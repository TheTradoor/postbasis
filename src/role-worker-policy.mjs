import { isSolanaError, SOLANA_ERROR__RPC__TRANSPORT_HTTP_ERROR } from '@solana/kit';
export const ROLE_RPC_OPTIONS={minRequestIntervalMs:300,retryDelayMs:1500,rateLimitDelayMs:3000};
export function roleErrorMessage(error){
 if(isSolanaError(error,SOLANA_ERROR__RPC__TRANSPORT_HTTP_ERROR)&&Number(error.context.statusCode)===429)return 'Devnet RPC is rate-limited. Wait before refreshing. Your key remains in this session; reconcile any pending signature before another transaction.';
 return isSolanaError(error)?`Devnet request failed (code ${error.context.__code}). Refresh and check any pending signature.`:error.message;
}
