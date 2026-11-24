"""Ranking and evaluation metrics matching the Node.js talent-eval harness.

Shared ground truth tested against test/fixtures/metric-vectors.json.
"""

import math
import numpy as np
import pandas as pd


def compute_ranks(arr):
    """Computes fractional ranks for a numeric array.

    Values are ranked ascending (smallest = rank 1). Ties receive average rank.
    """
    n = len(arr)
    if n == 0:
        return []
    indexed = [(float(val), idx) for idx, val in enumerate(arr)]
    indexed.sort(key=lambda x: x[0])

    ranks = [0.0] * n
    i = 0
    while i < n:
        j = i
        while j + 1 < n and indexed[j + 1][0] == indexed[i][0]:
            j += 1
        avg_rank = 1.0 + (i + j) / 2.0
        for k in range(i, j + 1):
            ranks[indexed[k][1]] = avg_rank
        i = j + 1
    return ranks


def pearson_correlation(x, y):
    """Computes Pearson correlation between two numeric vectors."""
    n = len(x)
    if n <= 1:
        return 0.0
    mean_x = sum(x) / n
    mean_y = sum(y) / n

    num = 0.0
    den_x = 0.0
    den_y = 0.0
    for i in range(n):
        dx = x[i] - mean_x
        dy = y[i] - mean_y
        num += dx * dy
        den_x += dx * dx
        den_y += dy * dy

    denom = math.sqrt(den_x * den_y)
    if denom == 0.0:
        return 0.0
    return num / denom


def compute_spearman(scores, fits):
    """Computes Spearman rank correlation between predictions and true fits.

    Returns None if either vector is missing, lengths differ, or length < 3
    (fewer than 3 pairs is undefined/unreliable).
    """
    if scores is None or fits is None or len(scores) != len(fits) or len(scores) < 3:
        return None

    first_s = scores[0]
    first_f = fits[0]
    if all(s == first_s for s in scores) or all(f == first_f for f in fits):
        return 0.0

    score_ranks = compute_ranks(scores)
    fit_ranks = compute_ranks(fits)
    return pearson_correlation(score_ranks, fit_ranks)


def compute_dcg(ranked_fits, k):
    """Computes DCG@k: sum_{i=1}^k (gain / log2(i + 1)) where gain = fit value."""
    dcg = 0.0
    limit = min(k, len(ranked_fits))
    for i in range(limit):
        gain = float(ranked_fits[i])
        dcg += gain / math.log2(i + 2.0)
    return dcg


def compute_ndcg(ranked_fits, all_fits_for_job, k):
    """Computes NDCG@k for a ranked list of fit values.

    Returns None if no candidates are relevant (fit >= 2), printing 'n/a'.
    """
    if not all_fits_for_job:
        return None
    total_relevant = sum(1 for f in all_fits_for_job if f >= 2)
    if total_relevant == 0:
        return None

    ideal_fits = sorted(all_fits_for_job, reverse=True)
    idcg = compute_dcg(ideal_fits, k)
    if idcg <= 0.0:
        return None
    dcg = compute_dcg(ranked_fits, k)
    return dcg / idcg


def compute_precision(ranked_fits, all_fits_for_job, k):
    """Computes Precision@k (relevant defined as fit >= 2).

    Returns None if the job has 0 relevant candidates.
    """
    total_relevant = sum(1 for f in all_fits_for_job if f >= 2)
    if total_relevant == 0:
        return None
    limit = min(k, len(ranked_fits))
    relevant_in_top_k = sum(1 for i in range(limit) if ranked_fits[i] >= 2)
    return relevant_in_top_k / float(k)


def compute_recall(ranked_fits, all_fits_for_job, k):
    """Computes Recall@k (relevant defined as fit >= 2).

    Returns None if the job has 0 relevant candidates.
    """
    total_relevant = sum(1 for f in all_fits_for_job if f >= 2)
    if total_relevant == 0:
        return None
    limit = min(k, len(ranked_fits))
    relevant_in_top_k = sum(1 for i in range(limit) if ranked_fits[i] >= 2)
    return relevant_in_top_k / float(total_relevant)


def evaluate_job_predictions(pairs):
    """Given a list of dicts with {candidate_id, score, fit}, computes metrics for this job.

    Sort order: score descending, then candidate_id ascending for stable tie-break.
    """
    sorted_pairs = sorted(
        pairs, key=lambda x: (-float(x["score"]), str(x["candidate_id"]))
    )
    ranked_fits = [p["fit"] for p in sorted_pairs]
    all_fits = [p["fit"] for p in pairs]
    scores = [float(p["score"]) for p in pairs]

    return {
        "ndcg3": compute_ndcg(ranked_fits, all_fits, 3),
        "ndcg5": compute_ndcg(ranked_fits, all_fits, 5),
        "p3": compute_precision(ranked_fits, all_fits, 3),
        "p5": compute_precision(ranked_fits, all_fits, 5),
        "r5": compute_recall(ranked_fits, all_fits, 5),
        "spearman": compute_spearman(scores, all_fits),
    }


def evaluate_all_jobs(df_with_preds, score_col="score", fit_col="fit"):
    """Evaluates metrics across all jobs in df and computes overall macro-averages."""
    job_ids = sorted(df_with_preds["job_id"].unique())
    job_results = {}
    valid_ndcg3 = []
    valid_ndcg5 = []
    valid_p3 = []
    valid_p5 = []
    valid_r5 = []
    valid_sp = []

    for jid in job_ids:
        job_df = df_with_preds[df_with_preds["job_id"] == jid]
        pairs = [
            {
                "candidate_id": row["candidate_id"],
                "score": row[score_col],
                "fit": row[fit_col],
            }
            for _, row in job_df.iterrows()
        ]
        metrics = evaluate_job_predictions(pairs)
        job_results[jid] = metrics

        if metrics["ndcg3"] is not None:
            valid_ndcg3.append(metrics["ndcg3"])
        if metrics["ndcg5"] is not None:
            valid_ndcg5.append(metrics["ndcg5"])
        if metrics["p3"] is not None:
            valid_p3.append(metrics["p3"])
        if metrics["p5"] is not None:
            valid_p5.append(metrics["p5"])
        if metrics["r5"] is not None:
            valid_r5.append(metrics["r5"])
        if metrics["spearman"] is not None:
            valid_sp.append(metrics["spearman"])

    mean_or_none = lambda lst: sum(lst) / len(lst) if lst else None

    overall = {
        "ndcg3": mean_or_none(valid_ndcg3),
        "ndcg5": mean_or_none(valid_ndcg5),
        "p3": mean_or_none(valid_p3),
        "p5": mean_or_none(valid_p5),
        "r5": mean_or_none(valid_r5),
        "spearman": mean_or_none(valid_sp),
    }
    return overall, job_results


def compute_bootstrap_ci_and_delta(
    df, model_score_col, baseline_score_col="baseline_score", rounds=1000, seed=42
):
    """Computes candidate-resampled 95% bootstrap intervals for:
    1. NDCG@5 of model
    2. Paired difference (NDCG@5_model - NDCG@5_baseline)
    """
    candidate_ids = sorted(df["candidate_id"].unique())
    n_cands = len(candidate_ids)
    if n_cands == 0:
        return {
            "model_ci": (0.0, 0.0),
            "paired_ci": (0.0, 0.0),
            "clears_baseline": False,
        }

    # Pre-extract data by job for fast evaluation
    # job_id -> list of (candidate_id_str, fit, model_score, base_score)
    job_records = {}
    for _, row in df.iterrows():
        jid = row["job_id"]
        cid = str(row["candidate_id"])
        fit = int(row["fit"]) if "fit" in row and pd.notna(row["fit"]) else 0
        m_score = float(row[model_score_col]) if pd.notna(row[model_score_col]) else 0.0
        b_score = float(row[baseline_score_col]) if (baseline_score_col in row and pd.notna(row[baseline_score_col])) else 0.0
        if jid not in job_records:
            job_records[jid] = []
        job_records[jid].append((cid, fit, m_score, b_score))

    rng = np.random.RandomState(seed)
    cand_array = np.array(candidate_ids)

    model_ndcgs = []
    deltas = []

    for _ in range(rounds):
        sampled_cands = rng.choice(cand_array, size=n_cands, replace=True)
        sampled_set = set(sampled_cands)

        job_m_ndcgs = []
        job_b_ndcgs = []

        for jid, records in job_records.items():
            filtered = [r for r in records if r[0] in sampled_set]
            if not filtered:
                continue
            all_fits = [r[1] for r in filtered]

            # Model ranking
            sorted_m = sorted(filtered, key=lambda x: (-x[2], x[0]))
            ranked_m_fits = [x[1] for x in sorted_m]
            m_val = compute_ndcg(ranked_m_fits, all_fits, 5)
            if m_val is not None:
                job_m_ndcgs.append(m_val)

            # Baseline ranking
            sorted_b = sorted(filtered, key=lambda x: (-x[3], x[0]))
            ranked_b_fits = [x[1] for x in sorted_b]
            b_val = compute_ndcg(ranked_b_fits, all_fits, 5)
            if b_val is not None:
                job_b_ndcgs.append(b_val)

        if job_m_ndcgs:
            m_mean = sum(job_m_ndcgs) / len(job_m_ndcgs)
            model_ndcgs.append(m_mean)
            if job_b_ndcgs:
                b_mean = sum(job_b_ndcgs) / len(job_b_ndcgs)
                deltas.append(m_mean - b_mean)

    if not model_ndcgs:
        model_ci = (0.0, 0.0)
    else:
        model_ndcgs.sort()
        low_idx = int(len(model_ndcgs) * 0.025)
        high_idx = min(len(model_ndcgs) - 1, int(len(model_ndcgs) * 0.975))
        model_ci = (model_ndcgs[low_idx], model_ndcgs[high_idx])

    if not deltas:
        paired_ci = (0.0, 0.0)
        clears = False
    else:
        deltas.sort()
        low_idx = int(len(deltas) * 0.025)
        high_idx = min(len(deltas) - 1, int(len(deltas) * 0.975))
        paired_ci = (deltas[low_idx], deltas[high_idx])
        clears = paired_ci[0] > 0.0

    return {
        "model_ci": model_ci,
        "paired_ci": paired_ci,
        "clears_baseline": clears,
    }
