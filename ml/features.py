"""Feature preparation and missing value imputation for talent ranking models.

Excludes non-feature metadata (candidate_id, job_id, split, fold, fit, rater_count,
baseline_score, skill_only_score). No demographic or institutional features exist.
"""

import pandas as pd
import numpy as np

BASE_NUMERIC_COLS = [
    "must_coverage",
    "must_missing_count",
    "nice_coverage",
    "nice_missing_count",
    "ambiguous_skill_count",
    "text_similarity",
    "skills_detected_count",
    "certification_match_count",
]

EXPERIENCE_NUMERIC_COLS = [
    "candidate_years",
    "job_min_years",
    "experience_gap_years",
]

FILL_RULES = {
    "must_coverage": {"neutral_fill": 0.0, "indicator": True},
    "must_missing_count": {"neutral_fill": 0.0, "indicator": True},
    "nice_coverage": {"neutral_fill": 0.0, "indicator": True},
    "nice_missing_count": {"neutral_fill": 0.0, "indicator": True},
    "ambiguous_skill_count": {"neutral_fill": 0.0, "indicator": True},
    "text_similarity": {"neutral_fill": 0.0, "indicator": True},
    "skills_detected_count": {"neutral_fill": 0.0, "indicator": True},
    "certification_match_count": {"neutral_fill": 0.0, "indicator": True},
    "candidate_years": {"neutral_fill": 0.0, "indicator": True},
    "job_min_years": {"neutral_fill": 0.0, "indicator": True},
    "experience_gap_years": {
        "neutral_fill": 0.0,
        "indicator": False,
        "note": "Missingness covered by candidate_years_missing",
    },
    "experience_status": {
        "categories": ["met", "below"],
        "neutral_fill": "not_stated",
        "note": "not_stated state covered by candidate_years_missing",
    },
}


def prepare_features(df, with_experience=True):
    """Extracts features, applies documented neutral fills, and creates missing indicators.

    Ensures one column carries each piece of information by avoiding duplicate
    missing-indicator or collinear status columns:
    - candidate_years_missing indicates unstated/missing experience years
    - experience_gap_years missingness is identical to candidate_years, so no duplicate indicator is created
    - experience_status_not_stated is covered by candidate_years_missing, so only met and below flags are created

    Returns:
        X: pd.DataFrame of numeric float features
        feature_order: list of column names
    """
    feature_cols = []
    data_dict = {}

    # 1. Base numeric columns
    for col in BASE_NUMERIC_COLS:
        series = pd.to_numeric(df[col], errors="coerce") if col in df.columns else pd.Series(0.0, index=df.index)
        is_missing = series.isna()
        if is_missing.any() and FILL_RULES[col].get("indicator", True):
            ind_col = f"{col}_missing"
            data_dict[ind_col] = is_missing.astype(float)
            feature_cols.append(ind_col)
        filled = series.fillna(FILL_RULES[col]["neutral_fill"]).astype(float)
        data_dict[col] = filled
        feature_cols.append(col)

    # 2. Experience columns if requested
    if with_experience:
        for col in EXPERIENCE_NUMERIC_COLS:
            series = pd.to_numeric(df[col], errors="coerce") if col in df.columns else pd.Series(0.0, index=df.index)
            is_missing = series.isna()
            if is_missing.any() and FILL_RULES[col].get("indicator", True):
                ind_col = f"{col}_missing"
                data_dict[ind_col] = is_missing.astype(float)
                feature_cols.append(ind_col)
            filled = series.fillna(FILL_RULES[col]["neutral_fill"]).astype(float)
            data_dict[col] = filled
            feature_cols.append(col)

        # Experience status flags (met and below only; not_stated is represented by candidate_years_missing)
        if "experience_status" in df.columns:
            status_series = df["experience_status"].fillna("not_stated").astype(str).str.lower()
        else:
            status_series = pd.Series("not_stated", index=df.index)

        data_dict["experience_status_met"] = (status_series == "met").astype(float)
        data_dict["experience_status_below"] = (status_series == "below").astype(float)
        feature_cols.extend([
            "experience_status_met",
            "experience_status_below",
        ])

    X = pd.DataFrame(data_dict, index=df.index)[feature_cols]
    return X, feature_cols
