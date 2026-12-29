# Changelog

What you will notice in each version. The measurements are in [docs/performance.md](docs/performance.md) and the design decisions in [docs/design.md](docs/design.md), both in Spanish.

## 1.0.0 · December 2026

The first version: Madrid's Cercanías trains, live, on a 3D model of the city.

- **The model.** Everything inside the M-30, with its buildings in 3D, parks, river, streets and railway lines. Turn it, tilt it and zoom in; a button takes you back to the whole city.
- **The trains.** They run along the real tracks, in the colour of their line, from the positions Renfe publishes every 20 seconds. Trains that have not left yet are not shown.
- **Touch a train** to see its line, where it is going, how late it is and its next station. If several are together, you choose which one. With a mouse, hovering gives you a summary.
- **Honest data.** The time and the age of the data are always on screen. A train that drops out of the data is followed by its timetable for a while, drawn see-through and marked as estimated.
- **Clear notices** when something is wrong: no connection, late data, no trains running, or trains only outside the M-30. Renfe's own service alerts are one tap away.
- **Private.** No accounts, no cookies, no tracking.

Known limits:

- Only Cercanías, and only inside the M-30. Line C1 now runs between Chamartín and the airport, so it does not appear.
- Tested in Chrome, on a mid-range Android phone and on Windows. Firefox and Safari have not been tried.
- If Renfe changed its train numbers without updating its timetable, the model could be left without trains and without saying why.
