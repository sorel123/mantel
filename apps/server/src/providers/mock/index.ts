import type { ProviderContext, Providers } from '../types.js';
import { mockCalendar } from './calendar.js';
import { emptyProviders } from './empty.js';
import { mockHome } from './home.js';
import { mockLists } from './lists.js';
import { mockPhotos } from './photos.js';
import { mockWeather } from './weather.js';

import { mockRing } from './ring.js';

export function mockProviders(ctx: ProviderContext): Providers {
  const providers: Providers = {
    calendar: mockCalendar(ctx),
    weather: mockWeather(ctx),
    photos: mockPhotos(ctx),
    home: mockHome(ctx),
    lists: mockLists(ctx),
    ring: mockRing(ctx),
  };
  return ctx.config.MOCK_EMPTY ? emptyProviders(providers) : providers;
}
