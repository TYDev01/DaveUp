-- Favourites on the inner ring of "Your Line" (V3 Home), kept per membership so
-- they follow the person across devices. NULL: not chosen yet (the app shows
-- the first people in their line). People who later leave the line are dropped
-- when the list is read.
ALTER TABLE membership ADD COLUMN line_favorites uuid[];
