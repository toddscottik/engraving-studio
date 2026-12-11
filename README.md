# Engraving Studio

A standalone personal-use editor for designing laser engravings on real items. The first design case is a curved inscription on the flat face of a bicycle chainring.

## Project status

The repository contains the product brief and a calibrated reference example. Development begins with a 2D editor. The chosen stack is TypeScript, React, and Zustand for the frontend, Node.js with TypeScript for the backend, and PostgreSQL for persistent project data.

## Start here

- [Product brief](docs/product.md) describes the workflow, export behavior, first milestone, and future merchant integration.
- [Chainring reference](references/chainring/README.md) explains the calibration and proposed engraving area. The adjacent JSON and PNG form a portable design example.
- [Agent instructions](AGENTS.md) describe how to work with the decisions, measurements, and acceptance criteria in this repository.
