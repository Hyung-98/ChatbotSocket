import { DefaultSession } from 'next-auth';
import { DefaultJWT } from 'next-auth/jwt';

declare module 'next-auth' {
  interface Session {
    user: {
      id: string;
      isGuest?: boolean;
      /** Epoch ms when a guest session ends. */
      guestExpiresAt?: number;
    } & DefaultSession['user'];
  }

  interface User {
    isGuest?: boolean;
  }
}

declare module 'next-auth/jwt' {
  interface JWT extends DefaultJWT {
    /** Missing once a guest session has expired. */
    id?: string;
    isGuest?: boolean;
    guestExpiresAt?: number;
  }
}
