import type { MetadataRoute } from 'next';

export default function manifest(): MetadataRoute.Manifest {
  return {
    id: '/today',
    name: 'Qone — Executive AI Assistant',
    short_name: 'Qone',
    description:
      'WhatsApp-native Executive AI Assistant with Commitment Radar, Approval-First Guardrails, Autonomous Missions, Encrypted Browser Vault, and Google Workspace.',
    start_url: '/today',
    scope: '/',
    display: 'standalone',
    orientation: 'portrait',
    theme_color: '#111827',
    background_color: '#FAFAFA',
    categories: ['productivity', 'business', 'communication'],
    prefer_related_applications: false,
    icons: [
      {
        src: '/icons/icon-192.png',
        sizes: '192x192',
        type: 'image/png',
        purpose: 'any',
      },
      {
        src: '/icons/icon-512.png',
        sizes: '512x512',
        type: 'image/png',
        purpose: 'any',
      },
      {
        src: '/icons/maskable-512.png',
        sizes: '512x512',
        type: 'image/png',
        purpose: 'maskable',
      },
    ],
    share_target: {
      action: '/today',
      method: 'GET',
      enctype: 'application/x-www-form-urlencoded',
      params: {
        title: 'title',
        text: 'shared',
        url: 'url',
      },
    },
    shortcuts: [
      {
        name: 'Morning Briefing',
        short_name: 'Briefing',
        description: 'Review priority human chats, approvals, and open commitments',
        url: '/today?tab=today',
        icons: [
          {
            src: '/icons/icon-192.png',
            sizes: '192x192',
            type: 'image/png',
          },
        ],
      },
      {
        name: 'Live Browser',
        short_name: 'Browser',
        description: 'Open Qone Cloud Browser with encrypted Vault login',
        url: '/browser',
        icons: [
          {
            src: '/icons/icon-192.png',
            sizes: '192x192',
            type: 'image/png',
          },
        ],
      },
    ],
  };
}
