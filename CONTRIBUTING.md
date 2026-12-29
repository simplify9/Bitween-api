# Contributing to Bitween

We welcome contributions from the community! This guide explains how to contribute to the Bitween project.

## 🚀 Ways to Contribute

- 🐛 **Bug Reports**: Help us identify and fix issues
- 💡 **Feature Requests**: Suggest new features and improvements
- 📝 **Documentation**: Improve documentation and examples
- 🔧 **Code Contributions**: Submit bug fixes and new features
- 🧪 **Testing**: Help expand test coverage
- 🌐 **Translations**: Add localization support

## 🛠️ Development Setup

### Prerequisites

- .NET 10 SDK
- Node 22 and Yarn 1 for the admin UI, and Python 3.12 or later for some tests; see [Development](docs/development.md#prerequisites) for the exact versions
- Git
- IDE/Editor (Visual Studio, VS Code, or JetBrains Rider)
- Docker, for local dependencies and every test suite but the unit tests
- Database (PostgreSQL, MySQL, or SQL Server)

### Fork and Clone

1. Fork the repository on GitHub
2. Clone your fork locally:

```bash
git clone https://github.com/YOUR-USERNAME/Bitween-api.git
cd Bitween-api
```

3. Add the upstream remote:

```bash
git remote add upstream https://github.com/simplify9/Bitween-api.git
```

### Build and Test

```bash
# Restore dependencies
dotnet restore

# Build the solution
dotnet build

# Run the unit tests. They need nothing else.
dotnet test SW.Bitween.UnitTests

# Run the application, once PostgreSQL, RabbitMQ and the settings from the quick start are in place
dotnet run --project SW.Bitween.Web
```

The settings are in the README's [quick start](README.md#quick-start). More on running and testing is in [Development](docs/development.md).

### NuGet Packages

Every package version is set once, in `Directory.Packages.props` at the repo root. A project lists
a package without a version (`<PackageReference Include="X" />`), and upgrading a package is one
line in that file. `nuget.config` restores every package from nuget.org.

## 📋 Development Guidelines

### Code Style

We follow standard C# coding conventions:

- Use PascalCase for class names, method names, and properties
- Use camelCase for local variables and method parameters
- Use meaningful names for variables and methods
- Add XML documentation comments for public APIs

Example:

```csharp
/// <summary>
/// Processes an incoming exchange message
/// </summary>
/// <param name="xchange">The exchange to process</param>
/// <returns>The processing result</returns>
public async Task<XchangeResult> ProcessXchange(Xchange xchange)
{
    // Implementation here
}
```

### Project Structure

- `SW.Bitween.Web/` - Main web application
- `SW.Bitween.Api/` - Core business logic and domain models
- `SW.Bitween.Web/ClientApp/` - The admin UI (React)
- `SW.Bitween.NativeAdapters/` - Built-in adapters
- `SW.Bitween.Adapters*/` - The adapter contract, and the broker and database adapters
- `SW.Bitween.Sdk/` - Shared models
- `SW.Bitween.Client/`, `sdk/` - Client libraries and adapter SDKs
- `SW.Bitween.Cli/` - The `bitween` command line
- `SW.Bitween.{Database}/` - Database-specific implementations
- `SW.Bitween.UnitTests/`, `IntegrationTests/`, `HttpTests/`, `TransportTests/` (each prefixed `SW.Bitween.`) - Tests
- `docs/` - Documentation

### Commit Messages

Follow the conventional commit format:

```
type(scope): description

[optional body]

[optional footer]
```

Types:
- `feat`: New feature
- `fix`: Bug fix
- `docs`: Documentation changes
- `style`: Code style changes (formatting, etc.)
- `refactor`: Code refactoring
- `test`: Adding or updating tests
- `chore`: Maintenance tasks

Examples:
```
feat(api): add support for XML document processing
fix(subscriptions): resolve filter expression parsing issue
docs(readme): update installation instructions
test(xchange): add unit tests for message validation
```

## 🐛 Reporting Bugs

### Before Submitting

1. Check existing issues to avoid duplicates
2. Update to the latest version to see if the issue persists
3. Gather relevant information about your environment

### Bug Report Template

```markdown
**Describe the bug**
A clear and concise description of what the bug is.

**To Reproduce**
Steps to reproduce the behavior:
1. Go to '...'
2. Click on '....'
3. Scroll down to '....'
4. See error

**Expected behavior**
A clear and concise description of what you expected to happen.

**Screenshots**
If applicable, add screenshots to help explain your problem.

**Environment:**
- OS: [e.g. Windows 10, Ubuntu 20.04]
- .NET Version: [e.g. 10.0]
- Bitween Version: [shown under Settings, About]
- Database: [e.g. PostgreSQL 15]

**Additional context**
Add any other context about the problem here.
```

## 💡 Feature Requests

### Before Submitting

1. Check if the feature already exists
2. Search existing feature requests
3. Consider if the feature fits the project scope

### Feature Request Template

```markdown
**Is your feature request related to a problem? Please describe.**
A clear and concise description of what the problem is.

**Describe the solution you'd like**
A clear and concise description of what you want to happen.

**Describe alternatives you've considered**
A clear and concise description of any alternative solutions or features you've considered.

**Additional context**
Add any other context or screenshots about the feature request here.
```

## 🔧 Pull Requests

### Before Submitting

1. Create a feature branch from `releases/r10.0-develop`, and open the pull request into that branch. `releases/r10.0`, the default branch, is what is released
2. Make your changes
3. Add tests for new functionality
4. Update documentation if needed
5. Ensure all tests pass
6. Follow the code style guidelines

### Pull Request Process

1. **Create a Branch**
   ```bash
   git fetch upstream
   git checkout -b feature/your-feature-name upstream/releases/r10.0-develop
   ```

2. **Make Changes**
   - Write clean, maintainable code
   - Add appropriate tests
   - Update documentation

3. **Test Your Changes**
   ```bash
   dotnet test SW.Bitween.UnitTests
   dotnet run --project SW.Bitween.Web
   ```

4. **Commit Changes**
   ```bash
   git add .
   git commit -m "feat(scope): description of changes"
   ```

5. **Push to Your Fork**
   ```bash
   git push origin feature/your-feature-name
   ```

6. **Create Pull Request**
   - Go to GitHub and create a pull request into `releases/r10.0-develop`
   - Use the template below
   - Provide a clear description
   - Link related issues

A pull request into a release branch builds the solution and runs the unit tests and the HTTP tests, plus one set of unit tests on Windows; a change to the UI runs its type check and Vitest tests. A change that only touches `docs/` or Markdown files skips the .NET checks.

### Pull Request Template

```markdown
## Description
Brief description of the changes made.

## Type of Change
- [ ] Bug fix (non-breaking change which fixes an issue)
- [ ] New feature (non-breaking change which adds functionality)
- [ ] Breaking change (fix or feature that would cause existing functionality to not work as expected)
- [ ] Documentation update

## Testing
- [ ] Unit tests pass
- [ ] Integration tests pass
- [ ] Manual testing completed

## Checklist
- [ ] My code follows the style guidelines of this project
- [ ] I have performed a self-review of my own code
- [ ] I have commented my code, particularly in hard-to-understand areas
- [ ] I have made corresponding changes to the documentation
- [ ] My changes generate no new warnings
- [ ] I have added tests that prove my fix is effective or that my feature works
- [ ] New and existing unit tests pass locally with my changes

## Related Issues
Fixes #(issue number)
```

## 🧪 Testing

### Running Tests

```bash
# Unit tests: no Docker or database needed
dotnet test SW.Bitween.UnitTests

# One class of them
dotnet test SW.Bitween.UnitTests --filter MigrationDriftTests

# Every .NET test project. Needs Docker, python3 and node, and downloads large images.
dotnet test

# Frontend, from SW.Bitween.Web/ClientApp
yarn test        # unit + component tests, no backend needed
yarn test:e2e    # end-to-end, against a running backend; tools/e2e.sh starts one from scratch
```

### Where a New Test Goes

Five layers, fastest first. (`SW.Bitween.TransportTests` also runs the built-in file transfer adapters against real servers in Docker.) Put a test in the lowest layer that can see the bug it guards against.

| Layer | Where | Use it for |
|---|---|---|
| Unit | `SW.Bitween.UnitTests` (MSTest); `ClientApp/src/**/__tests__/*.test.ts` (vitest) | Logic with no database, bus or screen: the mapping engine, transforms, schedules, parsing, the editor's reducer. |
| Integration | `SW.Bitween.IntegrationTests` (xUnit, real Postgres and RabbitMQ in Docker) | Anything that crosses into the database, the bus, or a permission guard. |
| HTTP | `SW.Bitween.HttpTests` (xUnit, the whole application over HTTP, in Docker) | Endpoints, permissions, the client library and the CLI as a caller sees them. |
| Component | `ClientApp/src/**/__tests__/*.test.tsx` (vitest in jsdom, against a mock network - see `src/__tests__/support`) | What one page shows and does: which controls appear, what a click sends, how an error reads. |
| End-to-end | `ClientApp/e2e` (Playwright, against the running backend) | A whole user journey through the real app, and what only a real browser can check: layout widths, drag and drop, two tabs. |

An end-to-end test that asserts what the engine returns, or what one page renders, belongs a layer down: it runs far slower, and fails for reasons that have nothing to do with what it tests.

### Writing Tests

Copy the shape of a test that is already there:

- Unit (MSTest): `SW.Bitween.UnitTests/AdapterContractTests.cs`
- Integration (xUnit): `SW.Bitween.IntegrationTests/Tests/RetryJobTests.cs`
- HTTP (xUnit): `SW.Bitween.HttpTests/BitweenCliTests.cs`

### Test Guidelines

- Write tests for all public APIs
- Use descriptive test names
- Follow AAA pattern (Arrange, Act, Assert)
- Mock external dependencies
- Test both success and failure scenarios

## 📚 Documentation

### Types of Documentation

1. **API Documentation**: Inline XML comments
2. **User Guides**: Markdown files in `docs/`. These and `README.md`, as on `releases/r10.0`, are what www.bitween.io/docs shows
3. **Code Comments**: For complex logic
4. **Examples**: Sample implementations

### Documentation Standards

- Use clear, concise language
- Provide code examples
- Include prerequisites and assumptions
- Keep documentation up to date with code changes

### Adding Documentation

```bash
# Add new documentation file
touch docs/new-feature.md

# Update existing documentation
vim docs/existing-file.md

```

## 🏗️ Architecture Decisions

### Adding New Features

Consider these questions:

1. Does this feature align with Bitween's core purpose?
2. Will it benefit the majority of users?
3. Can it be implemented without breaking existing functionality?
4. Does it follow established patterns in the codebase?

### Breaking Changes

- Avoid breaking changes when possible
- If necessary, provide migration path
- Update major version number
- Document breaking changes in release notes

## 🎯 Areas for Contribution

### High Priority

- [ ] Performance optimizations
- [ ] Enhanced error handling
- [ ] Additional database providers
- [ ] Improved monitoring/observability
- [ ] Security enhancements

### Medium Priority

- [ ] UI/UX improvements
- [ ] Additional adapter examples
- [ ] Integration with more external systems
- [ ] Enhanced search capabilities
- [ ] Better documentation

### Low Priority

- [ ] Additional language bindings
- [ ] Mobile applications
- [ ] Advanced analytics
- [ ] Machine learning features

## 🎉 Recognition

Contributors will be recognized in:

- Release notes
- GitHub contributors page
- Project website (if applicable)

## 📞 Getting Help

If you need help with contributing:

- 🐛 **Issues**: Create an issue for questions, bugs or feature requests
- 📧 **Email**: Contact maintainers directly for sensitive issues

## 📜 Code of Conduct

By participating in this project, you agree to abide by our Code of Conduct:

### Our Pledge

We pledge to make participation in our project a harassment-free experience for everyone, regardless of age, body size, disability, ethnicity, gender identity and expression, level of experience, nationality, personal appearance, race, religion, or sexual identity and orientation.

### Our Standards

Examples of behavior that contributes to creating a positive environment include:

- Using welcoming and inclusive language
- Being respectful of differing viewpoints and experiences
- Gracefully accepting constructive criticism
- Focusing on what is best for the community
- Showing empathy towards other community members

### Enforcement

Instances of abusive, harassing, or otherwise unacceptable behavior may be reported by contacting the project team. All complaints will be reviewed and investigated and will result in a response that is deemed necessary and appropriate to the circumstances.

## 📄 License

By submitting a contribution to Bitween, you agree that:

- your contribution is licensed under the GNU Affero General Public License v3.0, or under the MIT License if it is in `SW.Bitween.Sdk`, the client SDK (`SW.Bitween.Client`, `sdk/node-client`) or a `SW.Bitween.Sample*` project;
- you grant Simplify9 a perpetual, worldwide, royalty-free right to also license your contribution under other terms, including commercial licenses; and
- you have the right to make the contribution (for example, your employer permits it).

---

Thank you for contributing to Bitween! 🚀
