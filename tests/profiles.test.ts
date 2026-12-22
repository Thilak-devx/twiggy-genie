/**
 * Profile Guardrail Tests
 * Tests for diet, allergen, and budget validation
 */

import { describe, it, expect } from 'vitest';
import { checkDietCompatibility, checkAllergenConflict, checkBudget } from '../src/profiles/service';
import { Diet, Allergen } from '@prisma/client';

describe('Profile Guardrails', () => {
  describe('checkDietCompatibility', () => {
    it('should allow VEG user to order VEG dishes', () => {
      const result = checkDietCompatibility('VEG', 'VEG', false);
      expect(result.allowed).toBe(true);
    });

    it('should allow VEG user to order JAIN-friendly dishes', () => {
      const result = checkDietCompatibility('VEG', 'VEG', true);
      expect(result.allowed).toBe(true);
    });

    it('should reject VEG user ordering NONVEG dishes', () => {
      const result = checkDietCompatibility('VEG', 'NONVEG', false);
      expect(result.allowed).toBe(false);
      expect(result.reason).toContain('Non-vegetarian');
    });

    it('should allow JAIN user to order JAIN-friendly VEG dishes', () => {
      const result = checkDietCompatibility('JAIN', 'VEG', true);
      expect(result.allowed).toBe(true);
    });

    it('should reject JAIN user ordering non-JAIN VEG dishes', () => {
      const result = checkDietCompatibility('JAIN', 'VEG', false);
      expect(result.allowed).toBe(false);
      expect(result.reason).toContain('Jain-friendly');
    });

    it('should reject JAIN user ordering NONVEG dishes', () => {
      const result = checkDietCompatibility('JAIN', 'NONVEG', false);
      expect(result.allowed).toBe(false);
      expect(result.reason).toContain('Non-vegetarian');
    });

    it('should allow NONVEG user to order any dish type', () => {
      expect(checkDietCompatibility('NONVEG', 'VEG', false).allowed).toBe(true);
      expect(checkDietCompatibility('NONVEG', 'VEG', true).allowed).toBe(true);
      expect(checkDietCompatibility('NONVEG', 'NONVEG', false).allowed).toBe(true);
    });
  });

  describe('checkAllergenConflict', () => {
    it('should allow dish with no allergens for user with allergens', () => {
      const result = checkAllergenConflict(['PEANUT', 'DAIRY'], []);
      expect(result.allowed).toBe(true);
      expect(result.conflicts).toEqual([]);
    });

    it('should allow dish with allergens user does not have', () => {
      const result = checkAllergenConflict(['PEANUT'], ['DAIRY', 'GLUTEN']);
      expect(result.allowed).toBe(true);
      expect(result.conflicts).toEqual([]);
    });

    it('should reject dish containing user allergen', () => {
      const result = checkAllergenConflict(['PEANUT'], ['PEANUT', 'GLUTEN']);
      expect(result.allowed).toBe(false);
      expect(result.conflicts).toContain('PEANUT');
    });

    it('should reject dish containing multiple user allergens', () => {
      const result = checkAllergenConflict(['PEANUT', 'DAIRY'], ['PEANUT', 'DAIRY', 'GLUTEN']);
      expect(result.allowed).toBe(false);
      expect(result.conflicts).toContain('PEANUT');
      expect(result.conflicts).toContain('DAIRY');
    });

    it('should handle empty user allergens', () => {
      const result = checkAllergenConflict([], ['PEANUT', 'DAIRY']);
      expect(result.allowed).toBe(true);
    });

    it('should handle empty dish allergens', () => {
      const result = checkAllergenConflict(['PEANUT'], []);
      expect(result.allowed).toBe(true);
    });
  });

  describe('checkBudget', () => {
    it('should allow order within budget', () => {
      const result = checkBudget(500, 300);
      expect(result.allowed).toBe(true);
      expect(result.budget).toBe(500);
      expect(result.total).toBe(300);
    });

    it('should allow order exactly at budget', () => {
      const result = checkBudget(500, 500);
      expect(result.allowed).toBe(true);
    });

    it('should reject order exceeding budget', () => {
      const result = checkBudget(500, 600);
      expect(result.allowed).toBe(false);
      expect(result.budget).toBe(500);
      expect(result.total).toBe(600);
    });

    it('should allow any order when no budget set', () => {
      const result = checkBudget(null, 10000);
      expect(result.allowed).toBe(true);
      expect(result.budget).toBeNull();
      expect(result.total).toBe(10000);
    });

    it('should handle zero budget as no limit', () => {
      const result = checkBudget(0, 100);
      expect(result.allowed).toBe(true);
    });
  });
});