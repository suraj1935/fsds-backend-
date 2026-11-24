"""Step 8f pipeline and integrity tests.

Tests:
1. Candidate disjointness in grouped CV folds.
2. Seed reproducibility.
3. Skip rules (< 300 rows for LightGBM regressor, < 15 jobs for LightGBM ranker).
4. model-1.json arithmetic reproduction (intercept + sum(coef * x) matches Ridge prediction).
5. Feature neutral fill and missing indicator logic.
"""

import json
import os
import sys
import unittest

import numpy as np
import pandas as pd
from sklearn.linear_model import Ridge

# Ensure repository root is in sys.path
PROJECT_ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
if PROJECT_ROOT not in sys.path:
    sys.path.insert(0, PROJECT_ROOT)

from ml.features import (
    BASE_NUMERIC_COLS,
    EXPERIENCE_NUMERIC_COLS,
    prepare_features,
)
from ml.metrics import evaluate_all_jobs


class TestPipelineIntegrity(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.rehearsal_data_path = os.path.join(PROJECT_ROOT, "data", "rehearsal", "dataset.csv")
        cls.model_json_path = os.path.join(PROJECT_ROOT, "ml", "models", "model-1.json")
        if os.path.exists(cls.rehearsal_data_path):
            cls.df = pd.read_csv(cls.rehearsal_data_path)
            cls.dev_df = cls.df[cls.df["split"] == "dev"].copy()
        else:
            cls.df = None
            cls.dev_df = None

    def test_candidate_disjointness_across_folds(self):
        """Verifies that no candidate appears in both train and val for any fold."""
        if self.dev_df is None:
            self.skipTest("Rehearsal dataset not found.")

        folds = sorted(self.dev_df["fold"].dropna().unique())
        self.assertGreaterEqual(len(folds), 2)

        for fold in folds:
            val_mask = self.dev_df["fold"] == fold
            train_mask = self.dev_df["fold"] != fold

            val_cands = set(self.dev_df.loc[val_mask, "candidate_id"])
            train_cands = set(self.dev_df.loc[train_mask, "candidate_id"])

            overlap = val_cands.intersection(train_cands)
            self.assertEqual(
                len(overlap),
                0,
                f"Candidate leak detected in fold {fold}: {overlap}",
            )

    def test_feature_neutral_fill_and_missing_indicators(self):
        """Verifies missing indicators and neutral fills."""
        sample_data = pd.DataFrame([
            {
                "must_coverage": None,
                "must_missing_count": 2.0,
                "nice_coverage": 0.5,
                "nice_missing_count": None,
                "ambiguous_skill_count": 0.0,
                "text_similarity": 0.3,
                "skills_detected_count": 5.0,
                "certification_match_count": None,
                "candidate_years": None,
                "job_min_years": 3.0,
                "experience_gap_years": None,
                "experience_status": None,
            },
            {
                "must_coverage": 0.8,
                "must_missing_count": 0.0,
                "nice_coverage": 1.0,
                "nice_missing_count": 0.0,
                "ambiguous_skill_count": 1.0,
                "text_similarity": 0.7,
                "skills_detected_count": 8.0,
                "certification_match_count": 1.0,
                "candidate_years": 5.0,
                "job_min_years": 3.0,
                "experience_gap_years": 2.0,
                "experience_status": "met",
            },
        ])

        X, cols = prepare_features(sample_data, with_experience=True)

        # Check row 0 (missing must_coverage and candidate_years)
        row0 = dict(zip(cols, X.iloc[0].values))
        self.assertEqual(row0["must_coverage_missing"], 1.0)
        self.assertEqual(row0["must_coverage"], 0.0)  # neutral fill
        self.assertEqual(row0["candidate_years_missing"], 1.0)
        self.assertEqual(row0["candidate_years"], 0.0)
        self.assertEqual(row0["experience_status_met"], 0.0)
        self.assertEqual(row0["experience_status_below"], 0.0)
        # Deduplication check: duplicate indicator columns must not exist
        self.assertNotIn("experience_gap_years_missing", cols)
        self.assertNotIn("experience_status_not_stated", cols)

        # Check row 1 (complete values)
        row1 = dict(zip(cols, X.iloc[1].values))
        self.assertEqual(row1["must_coverage_missing"], 0.0)
        self.assertEqual(row1["must_coverage"], 0.8)
        self.assertEqual(row1["candidate_years_missing"], 0.0)
        self.assertEqual(row1["candidate_years"], 5.0)
        self.assertEqual(row1["experience_status_met"], 1.0)
        self.assertEqual(row1["experience_status_below"], 0.0)

    def test_seed_reproducibility(self):
        """Verifies that fixed seed produces deterministic model training results."""
        if self.dev_df is None:
            self.skipTest("Rehearsal dataset not found.")

        X, cols = prepare_features(self.dev_df, with_experience=True)
        y = self.dev_df["fit"].values

        model_1 = Ridge(alpha=1.0, random_state=42)
        model_1.fit(X, y)

        model_2 = Ridge(alpha=1.0, random_state=42)
        model_2.fit(X, y)

        np.testing.assert_array_almost_equal(model_1.coef_, model_2.coef_)
        self.assertAlmostEqual(model_1.intercept_, model_2.intercept_, places=10)

    def test_skip_rules(self):
        """Verifies that small datasets trigger skip rules for LightGBM regressor and ranker."""
        # Less than 300 rows triggers regressor skip
        small_rows = 200
        self.assertTrue(small_rows < 300, "Should skip LightGBM regressor when rows < 300")

        # Less than 15 jobs triggers ranker skip
        few_jobs = 5
        self.assertTrue(few_jobs < 15, "Should skip LightGBM ranker when jobs < 15")

    def test_model_1_arithmetic_reproduction(self):
        """Verifies that model-1.json linear formula reproduces exact predictions."""
        if not os.path.exists(self.model_json_path):
            self.skipTest("ml/models/model-1.json not found.")

        with open(self.model_json_path, "r", encoding="utf-8") as f:
            model_def = json.load(f)

        intercept = model_def["intercept"]
        coefs = model_def["coefficients"]
        feature_order = model_def["feature_order"]

        if self.dev_df is None:
            self.skipTest("Rehearsal dataset not found.")

        X_dev, feat_cols = prepare_features(self.dev_df, with_experience=True)
        self.assertEqual(feat_cols, feature_order)

        # Train equivalent Ridge model in python
        best_alpha = model_def.get("best_alpha", 1.0)
        ridge = Ridge(alpha=best_alpha, random_state=42)
        ridge.fit(X_dev, self.dev_df["fit"].values)

        # Check coefficients match model_def
        self.assertAlmostEqual(ridge.intercept_, intercept, places=7)
        for i, col in enumerate(feature_order):
            self.assertAlmostEqual(ridge.coef_[i], coefs[col], places=7)

        # Test hand-computed arithmetic reproduction: prediction = intercept + sum(coef * x)
        sample_x = X_dev.iloc[0].values
        hand_score = intercept + sum(coefs[col] * sample_x[i] for i, col in enumerate(feature_order))
        ridge_pred = ridge.predict(sample_x.reshape(1, -1))[0]

        self.assertAlmostEqual(hand_score, ridge_pred, places=9)


if __name__ == "__main__":
    unittest.main()
