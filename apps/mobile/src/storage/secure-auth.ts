/**
 * Hardware-backed token storage for iOS Keychain & Android Keystore via `expo-secure-store`.
 * Access token stays strictly in RAM; only the rotatable Refresh Token is persisted in SecureStore.
 */

const REFRESH_TOKEN_KEY = 'noteflow_mobile_refresh_token';

let inMemoryAccessToken: string | null = null;
let fallbackRefreshToken: string | null = null;

async function getSecureStoreModule() {
  try {
    return await import('expo-secure-store');
  } catch {
    return null;
  }
}

export function getMobileAccessToken(): string | null {
  return inMemoryAccessToken;
}

export async function setMobileTokens(
  accessToken: string | null,
  refreshToken?: string | null
): Promise<void> {
  inMemoryAccessToken = accessToken;
  if (refreshToken === undefined) return;

  fallbackRefreshToken = refreshToken;
  const secureStore = await getSecureStoreModule();
  if (!secureStore) return;

  try {
    if (refreshToken) {
      await secureStore.setItemAsync(REFRESH_TOKEN_KEY, refreshToken);
    } else {
      await secureStore.deleteItemAsync(REFRESH_TOKEN_KEY);
    }
  } catch {
    // Fallback remains in memory if SecureStore is unavailable on simulator/web
  }
}

export async function getStoredMobileRefreshToken(): Promise<string | null> {
  const secureStore = await getSecureStoreModule();
  if (secureStore) {
    try {
      const value = await secureStore.getItemAsync(REFRESH_TOKEN_KEY);
      if (value) return value;
    } catch {
      // Fallback below
    }
  }
  return fallbackRefreshToken;
}

export async function clearMobileTokens(): Promise<void> {
  await setMobileTokens(null, null);
}
