"""Unit tests for ml/metrics.py against shared test/fixtures/metric-vectors.json."""

import json
import os
import unittest

from ml.metrics import (
    compute_ndcg,
    compute_precision,
    compute_recall,
    compute_spearman,
)


class TestMetrics(unittest.TestCase):

    @classmethod
    def setUpClass(cls):
        fixture_path = os.path.join(
            os.path.dirname(__file__), "..", "..", "test", "fixtures", "metric-vectors.json"
        )
        with open(fixture_path, "r", encoding="utf-8") as f:
            cls.fixtures = json.load(f)["examples"]

    def test_shared_metric_vectors(self):
        for ex in self.fixtures:
            with self.subTest(example_id=ex["id"]):
                scores = ex["scores"]
                fits = ex["fits"]
                exp = ex["expected"]

                # Sorted pairs by score descending, then stable index
                indexed_pairs = sorted(
                    enumerate(zip(scores, fits)),
                    key=lambda x: (-x[1][0], x[0]),
                )
                ranked_fits = [p[1][1] for p in indexed_pairs]

                # 1. Precision@3
                p3 = compute_precision(ranked_fits, fits, 3)
                if exp["precisionAt3"] is None:
                    self.assertIsNone(p3)
                else:
                    self.assertAlmostEqual(p3, exp["precisionAt3"], delta=1e-4)

                # 2. Precision@5
                p5 = compute_precision(ranked_fits, fits, 5)
                if exp["precisionAt5"] is None:
                    self.assertIsNone(p5)
                else:
                    self.assertAlmostEqual(p5, exp["precisionAt5"], delta=1e-4)

                # 3. Recall@5
                r5 = compute_recall(ranked_fits, fits, 5)
                if exp["recallAt5"] is None:
                    self.assertIsNone(r5)
                else:
                    self.assertAlmostEqual(r5, exp["recallAt5"], delta=1e-4)

                # 4. NDCG@3
                n3 = compute_ndcg(ranked_fits, fits, 3)
                if exp["ndcgAt3"] is None:
                    self.assertIsNone(n3)
                else:
                    self.assertAlmostEqual(n3, exp["ndcgAt3"], delta=1e-4)

                # 5. NDCG@5
                n5 = compute_ndcg(ranked_fits, fits, 5)
                if exp["ndcgAt5"] is None:
                    self.assertIsNone(n5)
                else:
                    self.assertAlmostEqual(n5, exp["ndcgAt5"], delta=1e-4)

                # 6. Spearman
                sp = compute_spearman(scores, fits)
                if exp["spearman"] is None:
                    self.assertIsNone(sp)
                else:
                    self.assertAlmostEqual(sp, exp["spearman"], delta=1e-4)


if __name__ == "__main__":
    unittest.main()
