import NextAuth, { NextAuthOptions } from "next-auth";
import { PrismaAdapter } from "@next-auth/prisma-adapter";
import CredentialsProvider from "next-auth/providers/credentials";
import GoogleProvider from "next-auth/providers/google";
import { prisma } from "@/lib/prisma";
import bcrypt from "bcryptjs";

export const dynamic = "force-dynamic";

export const authOptions: NextAuthOptions = {
    adapter: PrismaAdapter(prisma),
    providers: [
        ...(process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET
            ? [
                  GoogleProvider({
                      clientId: process.env.GOOGLE_CLIENT_ID,
                      clientSecret: process.env.GOOGLE_CLIENT_SECRET,
                      allowDangerousEmailAccountLinking: true,
                      authorization: {
                          params: {
                              prompt: "select_account",
                              access_type: "offline",
                              response_type: "code",
                          },
                      },
                  }),
              ]
            : []),
        CredentialsProvider({
            name: "credentials",
            credentials: {
                email: { label: "Email", type: "email" },
                password: { label: "Password", type: "password" }
            },
            async authorize(credentials) {
                if (!credentials?.email || !credentials?.password) {
                    throw new Error("Invalid credentials");
                }
                const user = await prisma.user.findUnique({
                    where: { email: credentials.email }
                });
                if (!user || !user?.password) {
                    throw new Error("Invalid credentials");
                }
                const isCorrectPassword = await bcrypt.compare(
                    credentials.password,
                    user.password
                );
                if (!isCorrectPassword) {
                    throw new Error("Invalid credentials");
                }
                return user;
            }
        })
    ],
    pages: {
        signIn: '/login',
    },
    session: {
        strategy: "jwt",
    },
    callbacks: {
        async signIn({ user, account, profile }) {
            // Update the user details in the database when signing in via Google
            if (account?.provider === "google" && user.email) {
                try {
                    const googleProfile = profile as { picture?: string } | undefined;
                    await prisma.user.update({
                        where: { email: user.email },
                        data: {
                            name: user.name || profile?.name,
                            image: user.image || googleProfile?.picture || profile?.image,
                        }
                    });
                } catch (e) {
                    // Ignore error if user doesn't exist yet, NextAuth adapter will create it
                }
            }
            return true;
        },
        async session({ session, token }) {
            if (token && session.user) {
                session.user.id = token.id as string;
                session.user.role = token.role as string;
                session.user.isApproved = token.isApproved as boolean;
                session.user.isPremium = token.isPremium as boolean;
                session.user.credits = token.credits as number;
                
                // Ensure name and picture are always present in session
                if (token.name) session.user.name = token.name as string;
                if (token.picture) session.user.image = token.picture as string;
            }
            return session;
        },
        async jwt({ token, user, trigger, session }) {
            if (trigger === "update" && session) {
                // Keep token updated when explicitly calling update() from frontend
                token.credits = session.credits ?? token.credits;
                token.isPremium = session.isPremium ?? token.isPremium;
            }

            if (user) {
                token.id = user.id;
                token.role = (user as any).role || "TEACHER";
                token.isApproved = (user as any).isApproved || false;
                token.isPremium = (user as any).isPremium || false;
                token.credits = (user as any).credits ?? 3;
                
                // Store user's DB values in token so they persist across requests
                if (user.name) token.name = user.name;
                if ((user as any).image) token.picture = (user as any).image;
            }
            return token;
        }
    }
};

const handler = NextAuth(authOptions);

export { handler as GET, handler as POST };
