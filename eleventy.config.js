export default function (eleventyConfig) {
  eleventyConfig.addGlobalData("currentYear", () => new Date().getFullYear());
  eleventyConfig.addPassthroughCopy({ "src/assets": "assets" });
  eleventyConfig.addPassthroughCopy({ "public": "." });

  eleventyConfig.addCollection("services", (api) =>
    api.getFilteredByGlob("content/services/*.md").sort((a, b) => a.data.order - b.data.order)
  );

  eleventyConfig.addCollection("publishedArticles", (api) =>
    api.getFilteredByGlob("content/articles/*.md")
      .filter((item) => !item.data.draft)
      .sort((a, b) => new Date(b.data.date || 0) - new Date(a.data.date || 0))
  );

  eleventyConfig.addCollection("categories", (api) =>
    api.getFilteredByGlob("content/categories/*.md").sort((a, b) => a.data.order - b.data.order)
  );

  eleventyConfig.addCollection("publishedCases", (api) =>
    api.getFilteredByGlob("content/cases/*.md").filter((item) => !item.data.draft)
  );

  eleventyConfig.addCollection("publishedReviews", (api) =>
    api.getFilteredByGlob("content/reviews/*.md").filter((item) => !item.data.draft)
  );

  eleventyConfig.addFilter("money", (value) =>
    new Intl.NumberFormat("ru-RU").format(Number(value || 0)) + " ₽"
  );

  eleventyConfig.addFilter("jsonSafe", (value) =>
    JSON.stringify(value).replace(/</g, "\\u003c")
  );

  eleventyConfig.addFilter("dateRu", (value) => {
    if (!value) return "";
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? "" : new Intl.DateTimeFormat("ru-RU", { dateStyle: "long" }).format(date);
  });

  eleventyConfig.addFilter("isoDate", (value) => {
    if (!value) return "";
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? "" : date.toISOString().slice(0, 10);
  });

  return {
    dir: {
      input: ".",
      includes: "src/_includes",
      data: "data",
      output: "_site"
    },
    templateFormats: ["njk", "md"],
    markdownTemplateEngine: "njk",
    htmlTemplateEngine: "njk",
    pathPrefix: "/"
  };
}

