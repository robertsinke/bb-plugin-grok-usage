import { definePluginApp } from '@get-bb/plugin-sdk/app';

function GrokIcon({ className }: { className?: string }) {
  return <span aria-hidden="true" className={className} style={{ display: 'inline-block', backgroundColor: 'currentColor', mask: 'url("/api/v1/plugins/grok-build-usage/assets/icons/grok.svg") center / contain no-repeat' }} />;
}

export default definePluginApp(app => {
  app.slots.experimental_providerIcon({ providerKind: 'agent', providerId: 'acp-grok', icon: GrokIcon });
});
